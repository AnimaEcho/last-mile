# App Store pages

## The majority rule

Apple's [guideline 2.3.3](https://developer.apple.com/help/app-review/guideline-reference/2-3-3-screenshots/) asks that screenshots show the app in use. Treat it as a count, for each supported device and each localization: more than half the screenshots show the app in use.

| Screenshots | In use, at least |
|---|---|
| 3 | 2 |
| 4 | 3 |
| 5 | 3 |
| 6 | 4 |
| 10 | 6 |

The minimum is `floor(n / 2) + 1`. An even split fails.

What counts:

- Splash screens, title art and login only screens do not count toward the majority.
- A frame with marketing text over the app counts only when the main function of the app stays clearly visible. A small mockup behind dominant text does not count.
- Remove frames that show only hardware, or an overlay with no app behind it.
- A marketing image uploaded as a screenshot counts toward the total.
- App preview videos and their poster frames are outside both counts.
- The interface shown matches the current version.

A failure here is a rejection that can be fixed, not a ban. Audit every device set of every localization, since one set can pass while another fails.

## Frame one is a billboard

Make the first screenshot understandable on its own, at thumbnail size.

- A benefit in three to five words, in huge type with strong contrast.
- Proof or real interface on the same frame.
- Readable at thumbnail size. Check it small before anything else.

## Patterns that work

1. One idea per screen, with a headline that starts with a verb.
2. Break the frame with hands, stickers or chips that cross its edge.
3. Enlarge the one interface element that matters instead of shrinking the whole screen.
4. One accent color, on one word per headline.
5. A proof screen that shows a concrete result inside the app.
6. A style that fits the audience, not the trend.
7. Callouts drawn from the app's own components, so the marketing looks like the product.

## Claims

- Only proof you can back. No invented rating or user count, and verify any number shown.
- Apple recognitions, like a feature or an award, stay out of App Store assets, even when earned.
- The store, the site, the FAQ and the privacy labels say the same thing. A page that says private by design next to labels that show tracking loses trust and invites review.
