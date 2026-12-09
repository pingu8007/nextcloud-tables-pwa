<?php

declare(strict_types=1);

// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\TablesOffline\Controller;

use OCP\App\IAppManager;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\Defaults;
use OCP\IRequest;
use OCP\IURLGenerator;

/**
 * Serves the built client (static/index.html) as a standalone page, without
 * Nextcloud's layout or core scripts. The page holds no user data, so the
 * service worker can cache it for offline starts; the client asks the OCS API
 * who is logged in.
 */
class PageController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private IURLGenerator $urlGenerator,
		private IAppManager $appManager,
		private Defaults $defaults,
	) {
		parent::__construct($appName, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function index(): Response {
		$html = @file_get_contents(__DIR__ . '/../../static/index.html');
		if ($html === false) {
			return new DataDisplayResponse('tables_offline: client build missing (static/index.html)', Http::STATUS_INTERNAL_SERVER_ERROR,
				['Content-Type' => 'text/plain; charset=utf-8']);
		}

		$assetBase = $this->appManager->getAppWebPath($this->appName) . '/static/';
		$attrs = [
			'data-target' => 'nextcloud',
			'data-webroot' => $this->urlGenerator->getWebroot(),
			'data-shell' => $this->urlGenerator->linkToRoute($this->appName . '.page.index'),
			'data-sw' => $this->urlGenerator->linkToRoute($this->appName . '.service_worker.script'),
			'data-worker' => $this->urlGenerator->linkToRoute($this->appName . '.service_worker.worker'),
			'data-login' => $this->urlGenerator->linkToRoute('core.login.showLoginForm'),
			'data-home' => $this->urlGenerator->linkToDefaultPageUrl(),
			'data-primary' => $this->defaults->getColorPrimary(),
		];
		$attrString = '';
		foreach ($attrs as $k => $v) {
			$attrString .= ' ' . $k . '="' . htmlspecialchars((string)$v, ENT_QUOTES) . '"';
		}

		$html = str_replace(
			['src="./', 'href="./manifest.webmanifest"', 'href="./'],
			['src="' . $assetBase, 'href="' . $this->urlGenerator->linkToRoute('theming.Theming.getManifest', ['app' => $this->appName]) . '"', 'href="' . $assetBase],
			$html,
		);
		$html = preg_replace('/<html\b/', '<html' . $attrString, $html, 1);
		// CSP nonce: filled in by the template ($_['cspNonce'] is provided by Nextcloud)
		$html = preg_replace('/<script\b/', '<script nonce="__CSP_NONCE__"', $html);
		$html = str_replace('content="#0082c9"', 'content="' . htmlspecialchars($this->defaults->getColorPrimary(), ENT_QUOTES) . '"', $html);

		$response = new TemplateResponse($this->appName, 'index', ['html' => $html], TemplateResponse::RENDER_AS_BLANK);
		$csp = new ContentSecurityPolicy();
		// module Web Worker for offline filtering/sorting, and the service worker
		$csp->addAllowedWorkerSrcDomain('\'self\'');
		$response->setContentSecurityPolicy($csp);
		return $response;
	}
}
