# Original plan (verbatim, as first written by the user)

Recorded before any AI-assisted refinement, so the starting point is visible. Do not edit; changes go in `plan.md`.

## Product brief (input, verbatim)

> We want users to be able to set up alerts so they get notified when
> something important happens in the world — like breaking news, market
> movements, natural disasters, that kind of thing. Should work for both email
> and Slack. Make it flexible enough that we can add more channels later.
> We need an admin view too.

## My plan

End goal is an MVP web-application. It's self-contained, runs locally and does not need external services.

Back-end:
It has to a handle users, but let's hold off on a reg flow for now, we can add users manually from the admin at first.
Let's keep the notification sending services separately in a structure like services/email and services/slack and usem them this way from the main logic.
We are focusing on email first and moving to slack once email works.
A similar approach could be taken for the source services - I mean the one the provide the alerts.

Our data model could be as simple as:
Users
Alerts
Notifications

Admin: let's keep it in the same server and from the browser it could be accessible under the '/admin' url. let's hide it behind a simple auth. Adding admin users can remain manual, start with just one under admin/admin user/pass.
Views:

1. Users
2. Alerts
3. Notifications


Front-end:
Nothing fancy. Our views:

1. Login
2. Services: which notification services are active for the user, and the necessary settings for each
3. Notification list: the list of received notifications for the user - lets hold off this one for now, It's not strictly necessary


Stack: usual, with SQLite as a DB (but I'm open for other alternatives) and Tailwind for UI
