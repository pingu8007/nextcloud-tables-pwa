<?php

declare(strict_types=1);

// SPDX-License-Identifier: AGPL-3.0-or-later

return [
	'routes' => [
		// Standalone app shell; hash routing (#/n/...) handles everything below it.
		['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
		// Served from the app route (not the static folder) so its default scope is /apps/tables_offline/.
		['name' => 'service_worker#script', 'url' => '/sw.js', 'verb' => 'GET'],
		// The query Web Worker, also from the app route: a worker script is matched against
		// service worker scopes by its own URL, and the static folder is outside the scope.
		['name' => 'service_worker#worker', 'url' => '/worker.js', 'verb' => 'GET'],
	],
];
