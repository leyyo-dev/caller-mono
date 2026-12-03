# Limits

- `Set-Cookie` is meant never to be kept with an answer, so a cookie of the first call (a session among them) is not handed out again on a replay; but the kept headers are exactly those of `CALLER_IDEMPOTENCY_KEPT_HEADERS`, so a list that names `Set-Cookie` keeps and replays it. Leave it out of the list.
