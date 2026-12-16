# Changelog

## Unreleased (0.3.0)

### Changed

- Ports now count when comparing tabs. `localhost:3000` and `localhost:3001`
  are different pages, and so are `example.com:8443` and `example.com`. Before,
  the port was ignored, so two dev servers on one host looked like duplicates
  and one was closed. Default ports still match (`https://example.com:443` is
  `https://example.com`).
- Site rules can name a port (`localhost:3000`, `[::1]:8080/admin`) and then
  only apply on that port. A rule without a port still applies on every port.
- Site rule hosts are now case-insensitive and may be written in Unicode
  (`Example.com`, `münchen.de`). Before, those rules silently never matched.
  The path part of a rule stays case-sensitive.
- The popup now shows and edits the rule that actually applies to the current
  tab (the same longest-match lookup the background uses), instead of only an
  exact-text match. New rules created from the popup use the page's host with
  its port when it isn't the default (`localhost:3000`; `example.com` is
  unchanged), and the popup label shows that same string.
- A leading `http://` or `https://` in a site rule is ignored (and stripped
  when saved from the options page). Patterns containing `?`, `#` or `@` in
  the host part never match instead of being silently loosened.
- Non-ASCII paths in a rule (`example.com/café`) now match.
