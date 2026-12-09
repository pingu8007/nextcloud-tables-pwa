<?php

declare(strict_types=1);

// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\TablesPwa\Controller;

use OCP\App\IAppManager;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\IRequest;
use OCP\IURLGenerator;

/**
 * Serves static/sw.js from the app route, so the worker's default scope covers
 * the app page, and prefixes it with the install's paths. Public: the script
 * contains no user data, and update checks must not be redirected to login.
 */
class ServiceWorkerController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private IURLGenerator $urlGenerator,
		private IAppManager $appManager,
	) {
		parent::__construct($appName, $request);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function script(): DataDisplayResponse {
		$js = @file_get_contents(__DIR__ . '/../../static/sw.js');
		if ($js === false) {
			return new DataDisplayResponse('/* client build missing */', Http::STATUS_NOT_FOUND,
				['Content-Type' => 'text/javascript; charset=utf-8']);
		}
		$config = json_encode([
			'assetBase' => $this->appManager->getAppWebPath($this->appName) . '/static/',
			'shell' => $this->urlGenerator->linkToRoute($this->appName . '.page.index'),
			'worker' => $this->urlGenerator->linkToRoute($this->appName . '.service_worker.worker'),
		], JSON_UNESCAPED_SLASHES);
		$response = new DataDisplayResponse('self.__NCT=' . $config . ";\n" . $js, Http::STATUS_OK, [
			'Content-Type' => 'text/javascript; charset=utf-8',
			'Cache-Control' => 'no-cache',
		]);
		// A service worker is bound by its own script's CSP. DataDisplayResponse defaults to
		// default-src 'none', which would block the worker's fetch() of the files it caches
		// and of the Tables API; the regular policy allows connect-src 'self'.
		$response->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $response;
	}

	/** The built query worker (static/assets/query.worker.js), served inside the SW scope. */
	#[PublicPage]
	#[NoCSRFRequired]
	public function worker(): DataDisplayResponse {
		$file = __DIR__ . '/../../static/assets/query.worker.js';
		if (!is_file($file)) {
			// builds before the fixed name: take the newest hashed file
			$files = glob(__DIR__ . '/../../static/assets/query.worker-*.js') ?: [];
			usort($files, static fn (string $a, string $b): int => filemtime($b) <=> filemtime($a));
			$file = $files[0] ?? null;
		}
		$js = $file !== null ? @file_get_contents($file) : false;
		if ($js === false) {
			return new DataDisplayResponse('/* client build missing */', Http::STATUS_NOT_FOUND,
				['Content-Type' => 'text/javascript; charset=utf-8']);
		}
		$response = new DataDisplayResponse($js, Http::STATUS_OK, [
			'Content-Type' => 'text/javascript; charset=utf-8',
			'Cache-Control' => 'no-cache',
		]);
		$response->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $response;
	}
}
