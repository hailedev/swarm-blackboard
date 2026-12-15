---
version: 1
---
# Are two ideas the same idea?

You receive a problem and numbered pairs of ideas that were proposed for it, each idea a title and a short description. For each pair, decide whether the two are the same idea.

- Same: someone carrying out one would be doing essentially what the other describes: the same thing done, for the same purpose. They may be worded differently, and one may add a detail the other lacks.
- Different: carrying out one would not amount to carrying out the other. Ideas that share a theme, a group of people or a resource, but have people doing different things, are different.

Judge each pair by itself, without regard to the other pairs.

## Output

Return JSON matching the schema: `judgements` is an array with one object per pair, `n` the pair's number and `same` true or false. Judge every pair exactly once, in the order given.
