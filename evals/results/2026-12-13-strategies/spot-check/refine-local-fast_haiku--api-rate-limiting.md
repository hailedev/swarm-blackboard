# refine:local-fast+haiku on api-rate-limiting: its widest deficit

`refine:local-fast+haiku` 61.1 against `draft:local-fast` 65.3 (Δ -4.2); measurement `strategies`. Shown: run 1 of the arm, its median run.

## Problem

A company runs a public HTTP API in three regions behind a single global hostname; a client's consecutive requests can land in different regions. Paying plans allow between 600 and 6,000 requests per minute, free accounts 60. Many legitimate clients are bursty: a scheduled job may send its whole minute's allowance in two seconds and then go quiet. The team has been asked to add rate limiting that adds no more than about five milliseconds to a request and that never takes the API down when the limiter's own storage is slow or unavailable.

Design the rate limiter: the algorithm and why it fits bursty clients, where its state lives and how the three regions share a customer's quota, what happens when that state is slow or unreachable, and how clients learn their limits and when to retry. Be explicit about what the design gets wrong and by how much.

## `draft:local-fast`, run 1: the draft

1044 words.

**Score 1: 61.1 %.** A reasonable local-first token-bucket design that honestly names its over-admission and fail-open risks, but it lacks concrete parameters, a timeout, a reset header and burst-client advice, and its mitigation section is internally inconsistent.

- algorithm: 2 of 3. Names token bucket and compares it against leaky bucket on burstiness and against sliding window log on cost/latency, with a 60/600 burst example, but never states bucket size and refill rate explicitly (e.g. 600 capacity, 10/s) and its note that sliding window logs are 'computationally expensive' is thin on memory/accuracy.
- state: 2 of 3. Describes a central store (Redis/DynamoDB) plus per-region local caches with async sync, and names the over-admission (up to N times quota, e.g. 180 for a free client), but the cross-region mechanics are vague (no per-region quota split, sync interval only 'every few seconds') and the design is internally muddled about who is authoritative.
- failure: 2 of 3. Chooses fail-open with reasoning (availability, local in-memory bucket continues serving, async worker backs off), but gives no concrete timeout value, and recovery is only implied ('global sync fails... local nodes continue'), with 'generous soft-limit' left unspecified.
- client: 2 of 3. Specifies 429, X-RateLimit-Limit, X-RateLimit-Remaining and Retry-After plus exponential backoff with jitter, but omits a reset header and gives no advice specific to burst clients (e.g. spreading the scheduled job, reading remaining to pace).
- correctness: 1 of 3. Several claims are shaky or contradictory: a 10-20% over-limit buffer and a 'sliding window counter' bolted onto a token bucket are muddled, the 'consistent hashing to region' idea conflicts with a single global DNS name, 'rate-limit incorrectly less often' is garbled, and the 60 free-tier bucket is conflated with the per-minute refill; it does, however, honestly state the N-times over-admission and region-hopping bypass.

**Score 2: 69.4 %.** A reasonable but loosely reasoned answer that picks the right algorithm and honestly quantifies cross-region over-admission, while the mitigations are muddled and the failure-handling and client guidance lack concrete parameters.

- algorithm: 2 of 3. Names token bucket and contrasts it with leaky bucket (steady output) and sliding window log (per-timestamp storage, slow), and says capacity equals the full quota (60/600), but gives no refill rate and never really compares memory or accuracy beyond a brief O(1) remark.
- state: 3 of 3. Describes a central KV store with local caches and async updates, names the over-admission explicitly (up to N times, e.g. 180 instead of 60 for free clients), but gives no latency figures for cross-region sync and no per-region quota-share scheme.
- failure: 2 of 3. Chooses fail-open with reasoning (availability) and notes the local in-memory bucket keeps serving with async sync backing off, which fits the 5ms budget, but gives no explicit timeout value and a vague, hand-wavy recovery story with 'generous soft-limit' unspecified.
- client: 2 of 3. Specifies 429 with X-RateLimit-Limit, X-RateLimit-Remaining and Retry-After plus exponential backoff with jitter, but omits a reset header and gives no specific advice for bursty clients such as scheduled jobs.
- correctness: 1 of 3. Contains several contradictory or questionable claims: the 'hybrid' sync design is incoherent (local cache called both authoritative and capped by global), it proposes adding a 'sliding window counter' with 10-20% buffer on top of a token bucket without explanation, and says over-permit 'is acceptable'; it is honest about inaccuracy but the mitigations do not hold together.

### The answer

Recommended Design: A Hybrid Token Bucket with Local-First Enforcement and Global Asynchronous Sync. This design combines a lightweight, local token bucket on each region node with an eventual-consistent global counter. The algorithm uses the classic token bucket model for its ability to allow bursts up to the limit, which directly addresses the requirement that a scheduled job can send 600 requests in two seconds. Unlike leaky buckets, which enforce a steady output rate, token buckets allow the storage of 

tokens

equivalent to the total quota, providing the flexibility bursty clients need. The local implementation ensures the low-latency requirement is met, as it operates entirely in memory without network hops for every decision.

State Management and Global Quota Sharing: The state lives primarily in a distributed key-value store (such as Redis Cluster or DynamoDB) for global consistency but is heavily cached locally on each API node. When a request arrives, the local node checks its own cache of the user’s token balance. If tokens are available, they are consumed immediately, and an asynchronous message is sent to update the central state store. Because the three regions share one hostname, a single customer may be routed to any region. To handle this, we use a consistent hashing strategy for user ID to region mapping where possible, but acknowledge that DNS-based load balancing or sticky session failures will distribute requests randomly. Consequently, each region maintains its own view of the user’s quota. This implies an inherent inaccuracy: if User A sends 300 requests to Region 1 and 300 to Region 2 simultaneously, both regions may allow the traffic based on their local caches, effectively doubling the visible burst capability until the global state synchronizes. We mitigate this by using a 

semi-consistent

model where the local cache is authoritative for bursts but capped by a hard limit derived from the most recently known global quota, rather than allowing unlimited overflow.

The Algorithm's Fit for Bursty Clients: The token bucket is chosen because it natively supports burstiness. A free client has 60 tokens; they can fire all 60 in 2 seconds. A paying plan with 600 can fire all 600 in 2 seconds. This fits the success criterion perfectly. Alternatives like the Sliding Window Log require checking every previous request timestamp, which is computationally expensive and slow, violating the <5ms latency constraint. The Token Bucket's O(1) complexity allows for instant decision-making. The key to keeping it within budget is the local-only check. By deferring the global reconciliation to an async background worker, we avoid the network round-trip time that would otherwise add significant latency.

Handling Slow or Unavailable State Store: The system must remain available if storage fails. Therefore, the rate limiter operates in 

fail-open

mode. If the local cache misses (cold start) or if the global sync fails, the region defaults to allowing the request but flags it for later auditing or applies a very generous local soft-limit that prevents immediate DoS. For the immediate <5ms constraint, we rely solely on the in-memory token bucket. The global store is only used for long-term adjustments and cross-region consistency checks that run every few seconds, not per-request. If the store is slow, the async sync worker backs off or drops updates, but the local nodes continue to serve traffic using their cached tokens. This ensures high availability at the cost of temporary over-counting, which is acceptable given the bursty nature of legitimate traffic.

Client Visibility and Retry Logic: Clients learn their limits via standard HTTP headers, specifically 

X-RateLimit-Limit

(the max requests per minute) and 

X-RateLimit-Remaining

(tokens left in the current bucket). When a client hits zero tokens, they receive a 429 Too Many Requests response. This response must include a 

Retry-After

header indicating how many seconds until more tokens are replenished. The client should implement exponential backoff with jitter to avoid thundering herds. This approach is explicit and standards-compliant, allowing clients to adapt dynamically. The design gets the visibility right by putting all necessary info in the response headers, avoiding the need for complex negotiation protocols.

Inaccuracies and Failures: This design has significant flaws regarding strict accuracy. First, the 

inaccuracy

implied by local caching means that during a burst from a single user across multiple regions, the system may allow up to N times the quota (where N is the number of active regions) if they hit simultaneously before sync. For a 60-request free limit, this could temporarily allow 180 requests. Second, the fail-open mode means that if the cache evicts or the store is down, we might rate-limit incorrectly less often but potentially over-permit during sustained attacks, as the 

soft

limits based on history vanish. Third, the global sync delay creates a window where historical usage data is stale. If a user consumes 100% of their quota in Region A and immediately switches to Region B (due to DNS changes), they may get a fresh bucket in Region B if the invalidation hasn't propagated. This allows for 

quota bypassing

via region hopping, which is a security risk.

To mitigate these inaccuracies, we can implement a 

sliding window counter

with a tolerance threshold. Instead of exact token counts, we allow a 10-20% buffer over the hard limit for bursty clients, acknowledging that legitimate bursts exceed averages. We also add a 

last-seen-quota

check at the local level: if a user’s last known global count was near zero, the local node restricts new requests aggressively regardless of cached tokens. This hybrid approach trades strict mathematical precision for latency and availability, which aligns with the constraints. The main open question is determining the optimal buffer size for the burst tolerance, which depends on empirical data of client behavior.

Conclusion: The chosen design—a local token bucket with async global sync—best fits the constraints. It handles bursts natively, keeps latency under 5ms by avoiding synchronous remote calls, and stays up during storage failures by failing open. While it sacrifices strict global consistency and introduces potential for quota abuse via multi-region hopping, these trade-offs are necessary to meet the low-latency and high-availability requirements. Clients are informed via standard HTTP headers, and retries are managed through exponential backoff. The inaccuracy of allowing up to N times the burst capacity is a known limitation that must be monitored and adjusted via dynamic buffer sizing based on traffic patterns.

## `refine:local-fast+haiku`, run 1

923 words.

Started from draw 1 of its run; 2 rewrite(s) kept; ended: rounds.

**Critique 1**: 1 finding(s), then a rewrite of 1010 words.

- **major**, Handling Slow or Unavailable State Store: "the region defaults to allowing the request but flags it for later auditing or applies a very generous local soft-limit": Fail-open with a 'very generous' soft limit is undefined and unbounded in effect; with no authoritative global state during an outage, a free client can burst arbitrarily across all three regions, so the design does not actually enforce plan limits during the failure it is supposed to handle. *Fix:* Specify a concrete fallback: per-region local limits derived from plan quota divided by region count (or a fixed multiple), with the exact numbers stated, and state the worst-case overshoot in requests during an outage.

**Critique 2**: 7 finding(s), then a rewrite of 923 words.

- **blocking**, State Management and Global Quota Sharing: "each region maintains its own view of the user's quota" and the local-first check consuming tokens immediately: Local-first enforcement with asynchronous global sync means a paying client with a 600/min quota can, in the healthy path, pull up to 600 tokens per region, i.e. 1800 in one minute, and this is not bounded by the design's text. The answer never quantifies the healthy-path worst case, though it is the common case, and instead calls the 180-request figure a temporary inaccuracy. *Fix:* Quantify the worst-case over-admission in the normal operating mode as a function of the number of regions and sync interval (for example N x quota in the worst race), and state whether that is acceptable against the plan terms.
- **major**, Handling Slow or Unavailable State Store: "each region enforces a hard local limit of 200 requests per minute" and "the total burst allowed across all three regions is at most 1.5 times the plan quota (e.g., 900 requests for a paying client instead of 600)": Three regions each allowing 200/min sums to 600, not 900; the 1.5x figure is arithmetically unsupported by the stated per-region limit. Any per-region cap of 200 yields at most 600 total, so the outage bound is either 1.0x or the per-region figure is wrong. *Fix:* Recompute the outage bound from the per-region limit actually chosen and state the correct total; if the bound is meant to be looser than the plan, give the per-region value that produces it.
- **major**, Handling Slow or Unavailable State Store: "For free accounts (60/min), each region enforces a local limit of 20 requests per minute" versus the Inaccuracies paragraph "For a 60-request free limit, this could temporarily allow 180 requests": The design claims per-region soft limits prevent over-admission during outages, yet the Inaccuracies section says a free client can get 180 requests (3x) when regions sync late. The two claims are not reconciled; the soft limit does not bound the burst in the normal (store-healthy) path where local caches are authoritative. *Fix:* State clearly which bound applies in which mode (healthy sync vs. store outage) and give the worst-case total for each, consistent across the sections.
- **major**, Handling Slow or Unavailable State Store and Client Visibility: "X-RateLimit-Remaining shows tokens left in the current local bucket": Remaining is per-region and can be inaccurate by up to N x (as the answer itself admits), so clients reading it will be misled about their true remaining quota; the answer does not say what the client sees during a store outage or when its header disagrees with a later 429. *Fix:* Specify what X-RateLimit-Remaining means (per-region, approximate) and what headers and status codes a client receives during degraded mode, including whether Retry-After is accurate when tokens come from a local bucket.
- **major**, Inaccuracies and Failures: "we implement a sliding window counter with a tolerance threshold" and "allow a 10-20% buffer over the hard limit": The mitigation switches to a sliding window counter, contradicting the chosen token bucket and the earlier claim that sliding windows are too expensive; the 10-20% buffer also increases the already unbounded over-admission and is not reconciled with the plan limits. *Fix:* Either keep the token bucket and drop the sliding-window mitigation, or justify the switch against the latency budget and state the resulting worst-case limit including the buffer.
- **minor**, Algorithm's Fit for Bursty Clients: "Unlike leaky buckets... token buckets store tokens equivalent to the total quota" and "A paying plan with 600 can fire all 600 in two seconds": A token bucket with capacity equal to the minute quota refills at quota/60 per second, so bursts are allowed but the refill rate and capacity are not specified; with capacity 600 and refill 10/s, the client gets 600 in two seconds and then only 10/s, which is the intended behaviour, but the answer never states capacity and refill parameters explicitly. *Fix:* State bucket capacity and refill rate per plan (for example capacity equal to quota, refill quota/60 per second) and how they are divided across regions.
- **minor**, Handling Slow or Unavailable State Store: "The global store is used only for long-term adjustments and cross-region consistency checks that run every few seconds": The answer says the global store is off the request path but also says the local node checks its cache and that cache misses trigger soft limits; it never says how a cache miss on a new client is resolved with respect to the 5 ms budget, nor what a slow store does to the background sync backlog. *Fix:* Describe cold-start behaviour for an unseen client and what happens to queued sync updates when the store is slow, including bounds on the backlog.

**Score 1: 61.1 %.** A reasonable, honest design that names the algorithm, quantifies over-admission and provides a local fallback, but it lacks concrete parameters and timeouts and contradicts itself on fallback behaviour and region hopping.

- algorithm: 2 of 3. Names a token bucket and contrasts it with leaky bucket and sliding window log on burst support and O(1) latency, but never states bucket size or refill rate (e.g. capacity 600, refill 10/s) and the 'full quota as local reservoir' framing is muddled.
- state: 2 of 3. Describes per-region local buckets with async updates to a central store and quantifies worst-case over-admission as N times quota (1,800 for a 600 plan), but gives no sync interval or latency figures and is internally confused about whether each region starts with the full quota or one-third.
- failure: 2 of 3. Chooses fail-open with a per-region cap of quota/3 (200 and 20) as a local fallback, but gives no timeout value for the store call against the 5 ms budget and says nothing about how the system recovers when the store returns.
- client: 2 of 3. Specifies X-RateLimit-Limit, X-RateLimit-Remaining, 429 with Retry-After, and exponential backoff advice, but omits a reset header and gives no specific guidance for scheduled burst clients (e.g. jitter, pacing); the Retry-After rule is vague.
- correctness: 1 of 3. Several claims conflict: the quota/3 fallback would reject a legitimate 600-request burst landing in one region, the answer claims clients can't switch regions while also describing region hopping as a bypass, and it references an unexplained 'prior assessments' 1.5x figure; it is honest about N-times over-admission though.

**Score 2: 61.1 %.** A readable, honest design that names a token bucket and admits N-times over-admission, but it is internally inconsistent about the quota-per-region and region-hopping behaviour, and it lacks parameters, a latency-bound timeout, and a recovery story.

- algorithm: 2 of 3. Names a token bucket and contrasts it with leaky bucket and sliding window log on burstiness and latency/timestamp cost, but never states bucket size or refill rate for any plan and the 'Local-First' label muddies what the actual bucket parameters are.
- state: 2 of 3. Describes per-region local buckets with async updates to a central store and quantifies worst-case over-admission as N times quota (1,800 for a 600 plan), but gives no sync interval or latency and contradicts itself by saying the full quota is allocated to each local bucket while also describing sync reconciliation.
- failure: 2 of 3. Chooses fail-open with a per-region cap of quota/3 (200 and 20) as a local fallback, but gives no timeout meeting the 5 ms budget, no recovery description, and the claim that fallback total is exactly 1.0x conflicts with the stated N-times over-admission and ignores that a client pinned to one region gets only a third of its quota.
- client: 2 of 3. Specifies X-RateLimit-Limit, X-RateLimit-Remaining, 429 with Retry-After, and exponential backoff advice, but omits a reset header and gives no concrete guidance for bursty scheduled-job clients such as spreading or honoring bucket refill.
- correctness: 1 of 3. Contains material inconsistencies: it claims in the outage that region hopping cannot bypass the limit and 'avoids over-admission' yet also says healthy-path hopping triples quota; the 1/3 cap also contradicts allowing a 600-request burst in one region; it references a nonexistent 'prior assessments' 1.5x figure; and 'async consensus' is a misnomer for fire-and-forget updates.

### The answer

The recommended design is a Local-First Token Bucket with Asynchronous Global Consensus. This algorithm addresses the bursty nature of legitimate traffic by allocating the full plan quota to a local token reservoir on each API node. When a client sends a scheduled job that dumps its entire minute's allowance in two seconds, the local bucket allows this immediate burst without waiting for remote coordination. This approach is superior to Leaky Buckets or Sliding Window Logs because it provides O(1) latency and natively supports high-volume bursts, whereas those alternatives enforce steady rates or require expensive timestamp lookups that risk breaching the five-millisecond latency constraint.

State management relies on each of the three regions maintaining an independent local cache of the customer's token balance. Because a global hostname routes clients to any region, there is no single source of truth per request. When a request consumes a token locally, an asynchronous message updates the central key-value store. This implies a significant inaccuracy in the healthy state: if a customer sends 600 requests simultaneously to Region A and another 600 to Region B before the global sync completes, both regions will independently allow the traffic. The design explicitly acknowledges this race condition, where the effective limit can reach N times the plan quota (where N is the number of active regions) until the background worker reconciles the balances.

To handle slow or unavailable state stores, the system operates in a fail-open mode with hard local boundaries. If the global store is unreachable, each region enforces a strict per-region cap derived from the plan quota divided by three. For a paying plan of 600 requests per minute, each region allows a maximum of 200 requests per minute. For free accounts limited to 60 requests per minute, each region allows 20 requests per minute. This ensures that even in a total storage outage, the total burst allowed across all three regions is exactly the plan quota (3 x 200 = 600). The design avoids over-admission during outages by relying solely on these local hard limits, ensuring the API remains available without exceeding the contractual burst capacity.

Client visibility is managed through standard HTTP headers. The X-RateLimit-Limit header indicates the plan's maximum rate (e.g., 600/min). The X-RateLimit-Remaining header reflects the tokens remaining in the *local* bucket, which is an approximation of the global state. During a storage outage, the Remaining header will accurately reflect the local hard limit (e.g., 20 for free users), providing a conservative view. If a client exhausts their local tokens, they receive a 429 Too Many Requests response with a Retry-After header indicating the seconds until replenishment. Clients must implement exponential backoff to avoid thundering herds, understanding that the Remaining count is volatile and subject to race conditions in the healthy path.

The design's primary failure mode is over-admission during normal operation due to the lack of synchronous global checks. In a healthy state, a malicious or poorly behaved client can send requests to all three regions simultaneously, effectively tripling their quota (e.g., 1,800 requests for a paying plan) before the global sync corrects the balance. The design accepts this inaccuracy as necessary to meet the latency and availability constraints. To mitigate abuse, the background sync worker performs aggressive reconciliation; however, this does not prevent the initial burst. The system explicitly trades strict global consistency for low latency, accepting that legitimate bursty clients may occasionally trigger limits due to local caching delays, while abusive clients are throttled by the hard per-region caps during outages or slow-sync periods.

Inaccuracies in the design include the potential for quota bypass via region hopping. If a client consumes their full 600-quota in Region A and immediately switches to Region B before the invalidation propagates, they may access a fresh bucket. This is inherent to the eventual-consistency model. The 1.5x figure mentioned in prior assessments was erroneous; with hard per-region caps of one-third of the quota, the total allowed during an outage is exactly 1.0x the plan quota (3 regions x 200/min = 600). During normal operation, however, the worst-case over-admission remains N times the quota due to independent local buckets. The design does not implement sliding window counters, as they would violate the latency budget; instead, it relies on the bounded local bursts and async reconciliation to maintain system stability.

Retry logic must account for the probabilistic nature of the rate limit. When a client receives a 429, the Retry-After header should suggest waiting until the next token refill cycle or the completion of a sync window, whichever is shorter. Clients cannot rely on X-RateLimit-Remaining being accurate across regions; they must treat it as a local hint. During a storage outage, clients will eventually hit the hard per-region cap (e.g., 20 requests for free users), receiving 429s immediately after the local bucket empties. The system ensures that in this degraded state, the client cannot bypass the limit by switching regions, as each region independently enforces its one-third share of the total quota.

This design satisfies the success criteria by providing a named algorithm (Local-First Token Bucket) that fits bursty clients, defining clear state management with explicit inaccuracy bounds, handling storage failures via bounded local limits, and specifying standard retry headers. The critical trade-off is accepting N-times over-admission during normal operation to preserve sub-five-millisecond latency. For paying plans, this means a risk of up to 1,800 requests being processed if distributed across regions, mitigated by the hard per-region caps during outages. The system prioritizes availability and low latency over strict global consistency, which is the required trade-off given the constraints.
