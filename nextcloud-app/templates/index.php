<?php
// SPDX-License-Identifier: AGPL-3.0-or-later
// Rendered as a blank template: only the client's own HTML, no Nextcloud layout.
print_unescaped(str_replace('__CSP_NONCE__', $_['cspNonce'], $_['html']));
