# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [0.0.1] - 2022-10-15
- Initial release

## [0.0.2] - 2022-10-16
- Adding Gnome-keyring password

## [0.0.3] - 2023-10-03
- Addig Soup3 support

## [0.0.4] - 2023-10-03
- Visual grid enhancements

## [0.0.5] - 2026-12-18
- Fixed password dialog not opening on Cinnamon 6.x ("Tried to construct an object without a GType"): replaced the ModalDialog subclass with a function-based dialog factory
- URL-encode account and password in the login request (special characters previously broke authentication)
- Guard missing/unreadable keyring entry with an explicit on-screen notice instead of sending "null"
- Password dialog: prefill stored password, Show/Hide toggle, trim+reject empty input, close() instead of destroy(), error logging and visible notices on keyring failures
- Settings tooltip clarified: the account field expects the login email address
