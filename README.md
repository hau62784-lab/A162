# AutoPick Pro v6.6.12 — Build 162

Release metadata uses Build 162 throughout.

## Changes

- Build 162: Auto-reattach (Build 161) and duplicate-ID protection (Build 161) are retained unchanged.
- Single list: repeated identical source records are displayed once, with the server-group representation preferred. Inconsistent references, member data, or group membership remain locked. Existing reservation checks remain in place.
- Request Hook: malformed JSON is reported inline rather than using an additional confirmation dialog. Confirmation remains for live PICK endpoints.
- Removed historical build reports and logs; retained source, resources, fixtures, regression tests and the GitHub Actions workflow.

## Build and verification

Use `.github/workflows/build.yml` on a macOS GitHub Actions runner. It installs the necessary tools, downloads the pinned Frida devkit, validates the source, generates the Xcode project and builds/packages the IPA.

Local checks: `node --check frida-agent.js`, `node --test --test-concurrency=1 tests/*.test.js`, `php -l server/receive-orders.php`.

Not compiled with Xcode or tested on a physical iPhone or live server in this environment.

## Fixes in this revision (Request Hook / JSON Response Modifier)

- Request Hook: the URL of a hook can be edited after a sample exists ("Sửa URL"); the saved sample, headers and body move to the new URL.
- Request Hook: samples (method, headers, body, last response) are saved to a protected file (not backed up) when leaving the screen or the app. After restarting the app, a saved request can be edited and sent again as soon as Foody is attached; the agent builds the request from the saved data when it holds no live sample.
- Every JSON/text editor (request body, headers, response, modifier) has a "Toàn màn" button for a full-screen editor.
- JSON Response Modifier: a rule can either replace the whole response ("Cả response") or change single fields ("Từng trường": add / edit / delete, or pick paths from the sample). Field values may be text, number, true/false, null or any JSON value. Saving one style replaces the other after confirmation.
