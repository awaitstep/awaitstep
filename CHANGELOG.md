# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.2.1-beta.0](https://github.com/awaitstep/awaitstep/compare/v2.2.0...v2.2.1-beta.0) (2026-12-31)


### Bug Fixes

* **web:** keep a code field's text on screen after its larger editor closes ([5ec1c64](https://github.com/awaitstep/awaitstep/commit/5ec1c647f7bb836ca71975ae8a072ac174908216))
* **web:** say how long a queued run has waited, not that it runs ([5ec1c64](https://github.com/awaitstep/awaitstep/commit/5ec1c647f7bb836ca71975ae8a072ac174908216))
* **web:** stop marking an object in a request body as a code error ([5ec1c64](https://github.com/awaitstep/awaitstep/commit/5ec1c647f7bb836ca71975ae8a072ac174908216))

## [2.2.0](https://github.com/awaitstep/awaitstep/compare/v2.1.0...v2.2.0) (2026-12-29)

Built from the beta releases: [2.2.0-beta.0](https://github.com/awaitstep/awaitstep/releases/tag/v2.2.0-beta.0).

## [2.2.0-beta.0](https://github.com/awaitstep/awaitstep/compare/v2.1.0...v2.2.0-beta.0) (2026-12-29)


### Features

* add Steppy, the AI assistant that builds workflows with you ([1342f9c](https://github.com/awaitstep/awaitstep/commit/1342f9cd955a4acf79e704e621e39f7105199905))
* write lowercase names in the code of new workflows ([1342f9c](https://github.com/awaitstep/awaitstep/commit/1342f9cd955a4acf79e704e621e39f7105199905))


### Bug Fixes

* **web:** keep unsaved canvas edits when the workflow is read again ([1342f9c](https://github.com/awaitstep/awaitstep/commit/1342f9cd955a4acf79e704e621e39f7105199905))

## [2.1.0](https://github.com/awaitstep/awaitstep/compare/v2.0.0...v2.1.0) (2026-12-28)

Built from the beta releases: [2.1.0-beta.0](https://github.com/awaitstep/awaitstep/releases/tag/v2.1.0-beta.0), [2.1.0-beta.1](https://github.com/awaitstep/awaitstep/releases/tag/v2.1.0-beta.1), [2.1.0-beta.2](https://github.com/awaitstep/awaitstep/releases/tag/v2.1.0-beta.2).

## [2.1.0-beta.2](https://github.com/awaitstep/awaitstep/compare/v2.1.0-beta.1...v2.1.0-beta.2) (2026-12-28)


### Features

* add search, page reading and vector store nodes ([610a77e](https://github.com/awaitstep/awaitstep/commit/610a77e29d51cc74f2f122bc63793b1525f97b2e))
* add the AI Model node ([e3a6c0e](https://github.com/awaitstep/awaitstep/commit/e3a6c0e47f0a91416717913987efa85e1e815f9d))
* add thirteen integration nodes ([4ea760f](https://github.com/awaitstep/awaitstep/commit/4ea760f274740bd0f433f90105d346a02647d60b))
* edit and regenerate API keys ([0f8ba5f](https://github.com/awaitstep/awaitstep/commit/0f8ba5f3feb839b3e60151a0af1a45382ff54436))
* get a new person from sign-up to a workflow in fewer steps ([5a1b776](https://github.com/awaitstep/awaitstep/commit/5a1b776fee5bb4d6cd03aca5fc9621a3e7823404))
* let agent apps map bindings and edit project files ([68a4f46](https://github.com/awaitstep/awaitstep/commit/68a4f46e798661f084e5b0832135fd45f5fb6704))
* let instance owners set default notification channels for every organization ([599f806](https://github.com/awaitstep/awaitstep/commit/599f806b840e62bab81c1d9a86859f087373639c))
* send an organization's alerts to Slack, Discord, Telegram, email or a webhook ([8249562](https://github.com/awaitstep/awaitstep/commit/82495620b46cd243290ffd9caf38d4f71406ba09))
* send audit log entries such as new API keys and role changes as alerts ([50f08d7](https://github.com/awaitstep/awaitstep/commit/50f08d747b0f8317d37e7f0a0c3e0a0798954d96))
* send email through your own mail server on Docker and from source ([3b618ab](https://github.com/awaitstep/awaitstep/commit/3b618abe24ac321aae3fd48ec3d7e6f4edf65c7f))
* test Hyperdrive workflows against a database you choose ([4622508](https://github.com/awaitstep/awaitstep/commit/46225081f9dbad3eb363c6a813bfaeaa9e52afbb))
* **trigger:** let a schedule leave its inputs to the scheduled handler (sc-809) ([c097573](https://github.com/awaitstep/awaitstep/commit/c0975738f712e1ac92ff0a030778f66828422c45))
* **web:** run page with Steps, Canvas and Run output sections ([32b52e4](https://github.com/awaitstep/awaitstep/commit/32b52e41e84e7c986214d9e7a3ab595517a2b50c))


### Bug Fixes

* **api:** end the keys of people who leave an organization ([7aa199d](https://github.com/awaitstep/awaitstep/commit/7aa199de86c389eaeb0cdb872506acb2c85fd99f))
* **api:** refuse trigger code and dependencies in PATCH /workflows/:id ([08c27e3](https://github.com/awaitstep/awaitstep/commit/08c27e3a0fc92f3ffbbd239bddaca2f099f82167))
* check a run's input size after the Trigger node's defaults ([ae44060](https://github.com/awaitstep/awaitstep/commit/ae44060b39433ebe689135ad5fc2bf04574318b6))
* clean organization names and stop at 20 per owner ([2b6aa5c](https://github.com/awaitstep/awaitstep/commit/2b6aa5c00f9ba2cf4f4fc7fb3c5bf66427f20fdb))
* close the gaps the reviews found in what a deploy ships ([17832bc](https://github.com/awaitstep/awaitstep/commit/17832bc18cf7d0c97001f41d8f87e043a55a44f7))
* **codegen:** keep a value inside its place in a JSON setting ([8029255](https://github.com/awaitstep/awaitstep/commit/80292557b2341cd4b97de01f2206cc93143d0354))
* **codegen:** leave out an else that has no steps ([38aec49](https://github.com/awaitstep/awaitstep/commit/38aec497b00e52097771a93de66580fafb5c6167))
* **codegen:** leave out an else that has no steps ([#467](https://github.com/awaitstep/awaitstep/issues/467)) ([0c2da44](https://github.com/awaitstep/awaitstep/commit/0c2da4456df1573105d38bb610f68bfcf45c5c7f))
* **db:** count only the alert email that is sent toward the hourly limit ([25e24d5](https://github.com/awaitstep/awaitstep/commit/25e24d517e85f35928145100c6b6dcc6e5779a24))
* **db:** show a workflow's run times on its overview ([c238ed6](https://github.com/awaitstep/awaitstep/commit/c238ed6c731654c9c7484460dfd26d2d160bd15e))
* deploy the files a version holds, saving file changes first ([947a5b9](https://github.com/awaitstep/awaitstep/commit/947a5b927afd0a5a6985aad4637f98d477de04c3))
* finish the wording leftovers ([0f4d7fd](https://github.com/awaitstep/awaitstep/commit/0f4d7fdc56daff58d5f3587bc2eff3362462b3cc))
* finish using one word for each thing ([eb7eb16](https://github.com/awaitstep/awaitstep/commit/eb7eb1693c642d70a31655ebd2b9503aea389c00))
* **ir:** send a typed ${…} as text, and convert saved ones once ([1e3685d](https://github.com/awaitstep/awaitstep/commit/1e3685da0adab1aadbe2c4c6742b10dbfab52a43))
* **ir:** send a typed ${…} as text, and convert saved ones once ([#466](https://github.com/awaitstep/awaitstep/issues/466)) ([c68af49](https://github.com/awaitstep/awaitstep/commit/c68af491f39e9cd718ecf435565058be45a61e39))
* keep a version as it ships while its deploy is running ([0c137dc](https://github.com/awaitstep/awaitstep/commit/0c137dce9255a00decac975d27b4dabe4def713e))
* keep an owner when two leave at the same moment ([b7ada65](https://github.com/awaitstep/awaitstep/commit/b7ada65535cfdd5423f26ed82d6f4bb80f51c06c))
* keep the spaces of multi-line text in generated code ([8895b41](https://github.com/awaitstep/awaitstep/commit/8895b41277ee0c9a402fa8726c7fb7f07667243c))
* leave text and comments that look like an import in place ([8e88402](https://github.com/awaitstep/awaitstep/commit/8e88402bf7b779dcf0212b1e9b46fbc7894d6c11))
* name the calls a test session doesn't run ([84f1e56](https://github.com/awaitstep/awaitstep/commit/84f1e560446ed3545f7a38ecd46438f597641604))
* **provider-cloudflare:** support createBatch's object form and deleteBatch in handlers (sc-814) ([b02ab2c](https://github.com/awaitstep/awaitstep/commit/b02ab2cab360823d74b07eb10858f918423910fa))
* record a consumer added on the canvas in the version ([2db2700](https://github.com/awaitstep/awaitstep/commit/2db2700add3fd276293c49f96a0e049b1eff22cc))
* **registry:** stop the Supabase node when its filter can't be used ([2913320](https://github.com/awaitstep/awaitstep/commit/2913320f76f66e5063f1b936515b4afdbb3716f6))
* say that calls to a worker's own URL are recorded as runs ([e4daba6](https://github.com/awaitstep/awaitstep/commit/e4daba61334bd5b0dc3bacbf8b52efe3c1036f1d))
* say what is wrong and what to do in API reasons ([c7d73d8](https://github.com/awaitstep/awaitstep/commit/c7d73d8572fcac94f9ae6106bfc6bd6e787b6672))
* **skills:** convert n8n loops, waits and Data Tables correctly ([fa1125b](https://github.com/awaitstep/awaitstep/commit/fa1125ba2a61df7a71e99fd47b8d90fa5c47bdff))
* stop a paused run's clock at the moment it was paused ([be199db](https://github.com/awaitstep/awaitstep/commit/be199db13de0c23fe6e9ba914fb2bc28f49e6124))
* stop runs on an account taken from the project ([9584f71](https://github.com/awaitstep/awaitstep/commit/9584f71dd0751f5f2a16727e6c6250ebbcdbeedd))
* treat two connections to one account as one place to deploy ([b9b7527](https://github.com/awaitstep/awaitstep/commit/b9b7527ae2b52536bd2e72dbff5c9550d8c0b1f2))
* use one word for each thing in the app, API and docs ([7aaa998](https://github.com/awaitstep/awaitstep/commit/7aaa9989e0a4c02e2a116d283de68e38d7c6c6e6))
* **web:** accept Cloudflare's own KV, D1, R2 and Queue calls in the editor ([6dc1ecb](https://github.com/awaitstep/awaitstep/commit/6dc1ecb3519a49138acbf360372f0190cc1ebaaf))
* **web:** clear a key-value field when its JSON is null ([a4397bc](https://github.com/awaitstep/awaitstep/commit/a4397bc320e7e3995d156d64192ebd69c7655c70))
* **web:** keep the page's script nonce out of reach of style rules ([9e345ed](https://github.com/awaitstep/awaitstep/commit/9e345ed9acef315c8cd18f7418adc3d20d4c18a1))
* **web:** put a run's timeline and canvas in one Steps section ([9a7eef6](https://github.com/awaitstep/awaitstep/commit/9a7eef6a6709f7985059e05ca3c064a21ba13115))
* **web:** set the schedules on the Trigger node apart with a line and space ([18678b1](https://github.com/awaitstep/awaitstep/commit/18678b1ca6cc095f5163424dcff35c42de23567f))
* **web:** show the API's reason or a plain line when an action fails ([6f4db6b](https://github.com/awaitstep/awaitstep/commit/6f4db6b0f69155de15d49134d80eb14450a7b155))
* **web:** suggest a secret by the name code reads ([c88fa2c](https://github.com/awaitstep/awaitstep/commit/c88fa2c18647fdf959bd2d3d9e24aef240fea0eb))

## [2.1.0-beta.1](https://github.com/awaitstep/awaitstep/compare/v2.1.0-beta.0...v2.1.0-beta.1) (2026-12-23)


### Features

* give every canvas action its own button, and add a compact view ([3df5dcf](https://github.com/awaitstep/awaitstep/commit/3df5dcf0f9b244a563c5421255996a1fc977b000))
* give the Scripts & nodes editor the Code view's design ([50f29e6](https://github.com/awaitstep/awaitstep/commit/50f29e664cef36da7c4ef683fdd6ec03c2047096))
* redesign the Code view's side bar, step settings and Add step dialog ([0cd9683](https://github.com/awaitstep/awaitstep/commit/0cd9683fd291a218fbbb1cfbebd0cd677b3a31a6))


### Bug Fixes

* a durable step returns its value even when nothing reads it, so the run shows it (sc-717) ([d96ae28](https://github.com/awaitstep/awaitstep/commit/d96ae284dc82511e987aaed58478164cfbb34960))
* an object key named inputs is not a read of every input (sc-672) ([4ce7e18](https://github.com/awaitstep/awaitstep/commit/4ce7e18e3bf79b1c84f22e4d4b654af24028b086))
* clear ended processes in the Docker image ([f7c5741](https://github.com/awaitstep/awaitstep/commit/f7c5741d66f5b39a32333b79ac3fb34140ecc909))
* close test servers left running by an API that was killed ([5e1c98f](https://github.com/awaitstep/awaitstep/commit/5e1c98fcb89b31798233f144d42a215fcfa221b3))
* close the deploy overlay on Cancel and open the editor on the canvas ([e15c51e](https://github.com/awaitstep/awaitstep/commit/e15c51e4261e7733132fc8713d6105afd75ca81e))
* declare a catch path's err and a loop's item to condition editors (sc-686) ([b15c5d5](https://github.com/awaitstep/awaitstep/commit/b15c5d5a43cd53347e186a02754cfc87ad23da23))
* declare and save only the values something reads, in every block (sc-672) ([7619984](https://github.com/awaitstep/awaitstep/commit/761998472ac19f74fb71a536ad015ecd1f025bba))
* end test servers for good when they are stopped or the API exits ([107c8fa](https://github.com/awaitstep/awaitstep/commit/107c8fa7b3906a8e5762907279559ea644a6c4ef))
* find bindings only where code uses them, not in comments, strings or setting names (sc-697) ([38a8c07](https://github.com/awaitstep/awaitstep/commit/38a8c0764699a4cbe484c42e424ff7cffc92579e))
* keep a name an inline step declares with let reassignable in the editor (sc-712) ([3f94934](https://github.com/awaitstep/awaitstep/commit/3f9493418a424a2d523892432f27d531c046e6c4))
* keep the expression box's Enter to itself, so code editors add lines again (sc-712) ([7fc56d2](https://github.com/awaitstep/awaitstep/commit/7fc56d2a1cf6d4e47c3738e82a1623aa54a7533b))
* never overwrite variables someone else saved while the form was open ([45babd3](https://github.com/awaitstep/awaitstep/commit/45babd3429e2502403d6136cba605c96b30da624))
* never send a test run to another session's server ([372d469](https://github.com/awaitstep/awaitstep/commit/372d469c44027ac337116e2d787f9e7c62e9306e))
* read every name an inline step declares, a return in a case block, and a regular expression after a condition (sc-690) ([42c4db0](https://github.com/awaitstep/awaitstep/commit/42c4db0c2d8d27350f3bbd773f00b858fe4ebc98))
* refuse a condition or step input that names what isn't in scope (sc-686) ([307fca6](https://github.com/awaitstep/awaitstep/commit/307fca6ca14c51cdc1029864e3dc93f59ff910ce))
* run a loop or parallel of inline code as plain code, so a resumed run keeps what it sets (sc-705) ([b649c03](https://github.com/awaitstep/awaitstep/commit/b649c03e453c87dddcbb8d3ba1eee531f47b011a))
* run an HTTP Request as a step by default in a workflow (sc-723) ([4e6387e](https://github.com/awaitstep/awaitstep/commit/4e6387ea0049504188654819583ec77515baaa34))
* send each usage report in the usage-sync template as a step of its own (sc-705) ([49c248b](https://github.com/awaitstep/awaitstep/commit/49c248ba1ace1b8cdcb496f8855c1da22f428a95))

## [2.1.0-beta.0](https://github.com/awaitstep/awaitstep/compare/v2.0.0...v2.1.0-beta.0) (2026-12-20)


### Features

* agent apps manage variables and the Library over MCP (sc-628) ([#415](https://github.com/awaitstep/awaitstep/issues/415)) ([1c402c3](https://github.com/awaitstep/awaitstep/commit/1c402c3710f6507abd2eb123f18f84ed4d7a31e7))
* agent apps manage variables without seeing values ([6138e77](https://github.com/awaitstep/awaitstep/commit/6138e77041171895a18e5e1cb334463e043e6956))
* agent apps read and write the Library ([869ef38](https://github.com/awaitstep/awaitstep/commit/869ef381d328a25f6f8947593144644e88fa3ae5))
* agent apps sign in over OAuth and call /api/mcp ([d1f30a8](https://github.com/awaitstep/awaitstep/commit/d1f30a89622461a6bd90f376baefd31208b5426e))
* agent apps take down and delete workflows ([e744dd2](https://github.com/awaitstep/awaitstep/commit/e744dd224f8f8e3570c4d01f8df281ab62dd8961))
* agent apps take down and delete workflows; only a person unlocks (sc-634) ([#416](https://github.com/awaitstep/awaitstep/issues/416)) ([9238a94](https://github.com/awaitstep/awaitstep/commit/9238a94d90b26022f8c28bfe5527ca7c01964350))
* agent apps test workflows before deploying ([acffbd7](https://github.com/awaitstep/awaitstep/commit/acffbd7cdf18fad79891ccfbd22cca59c764144f))
* Connected apps page in your account ([ca58c7f](https://github.com/awaitstep/awaitstep/commit/ca58c7f09aea8976580736eced6712d112b38a39))
* consent and sign-in pages for agent apps ([f4a3e43](https://github.com/awaitstep/awaitstep/commit/f4a3e430403d31705b725524f24e2e376982067e))
* let agent apps build, deploy and run workflows over MCP ([9cc4ca8](https://github.com/awaitstep/awaitstep/commit/9cc4ca80d35b77100b57b318b8e0e7212ae5ed11))
* list and disconnect your own agent apps ([9157db9](https://github.com/awaitstep/awaitstep/commit/9157db9210837cce8317291bff581c761ca51343))
* only a person unlocks a version ([86c8774](https://github.com/awaitstep/awaitstep/commit/86c877459593779658ec91cbc3db7bdbe35585c5))
* read a test run and its logs as JSON ([09b1b4c](https://github.com/awaitstep/awaitstep/commit/09b1b4cd65002832b456b3889f2659e92e028b08))
* record a function's own runs, and read {{inputs.name}} in node fields ([#389](https://github.com/awaitstep/awaitstep/issues/389)) ([15b8c8e](https://github.com/awaitstep/awaitstep/commit/15b8c8e6f05e58e4c2ba7f272adb4e9dd9b46acd))
* report runs from a deployed function ([c024929](https://github.com/awaitstep/awaitstep/commit/c02492919a064a0a45b887be941798370a37dbd1))
* take a function's reports of its own runs ([fe706de](https://github.com/awaitstep/awaitstep/commit/fe706deb701130d63af81c28861d24c4782f85a5))


### Bug Fixes

* bound the field scope check's work on crafted graphs ([f013c93](https://github.com/awaitstep/awaitstep/commit/f013c93b8d896b6048ea9037bb8e5c0b7d725b23))
* deploy a time-zone schedule as its own UTC triggers, not an every-minute one ([e45ae22](https://github.com/awaitstep/awaitstep/commit/e45ae22a163c9de56237dd4d57a0dc13abb5bd06))
* disable Call for a function with HTTP off ([335aa38](https://github.com/awaitstep/awaitstep/commit/335aa3897461cbee89453139eb986366e0c433ba))
* give a time-zone schedule no trigger for a clock jump its daily triggers already fire at ([e1de686](https://github.com/awaitstep/awaitstep/commit/e1de68651fcbd5e082ec9aa4af05fc0bc64716c6))
* hide Call Workflow's wait settings in a function ([06b3fa2](https://github.com/awaitstep/awaitstep/commit/06b3fa200f7831b89182823140d06851ca60b34a))
* hold a field's reads to what is in scope on every path ([0299cd6](https://github.com/awaitstep/awaitstep/commit/0299cd6fb91f6e5e54467cd9acf4b6a057c83f9e))
* hold every duration to the way the canvas writes it ([a1341ba](https://github.com/awaitstep/awaitstep/commit/a1341babfed1e187d27ff5235cbdfaf9a22c0e3b))
* hold version locks on the account, and let unreadable accounts be taken down, removed or fixed ([865c536](https://github.com/awaitstep/awaitstep/commit/865c536d73f33a709082d8878ab25ca7b5716550))
* import by kind, lock kind after creation, steer skills to Functions ([#388](https://github.com/awaitstep/awaitstep/issues/388)) ([7718c52](https://github.com/awaitstep/awaitstep/commit/7718c5285396a20c259949920d77a575c58069e0))
* import workflows and functions from their own cards ([3b51ca2](https://github.com/awaitstep/awaitstep/commit/3b51ca22fefb7c588a9885c3362372f0d0b4fd2d))
* keep a deploy's time on one line ([83c68ca](https://github.com/awaitstep/awaitstep/commit/83c68ca65d44c75e750dabae765753a19614f284))
* let a node's fields read what it is given as {{inputs.name}} ([3a36466](https://github.com/awaitstep/awaitstep/commit/3a36466b88a797d58a30c78394f38a24bfd69431))
* lock a workflow or function's kind after creation ([8e45b78](https://github.com/awaitstep/awaitstep/commit/8e45b78a8d56c15d1a157b303d00ec9f7f98b23a))
* mark agent apps on the keys pages ([b723fbf](https://github.com/awaitstep/awaitstep/commit/b723fbf333ae6e973d100c019143c51ac5dafe0b))
* read {{inputs.name}} as the generated code has it ([4cb724d](https://github.com/awaitstep/awaitstep/commit/4cb724dcbb2d10b95deb98712eb9586bff032b50))
* read HTTP off as a call does, and keep a run's time its own ([7ec895e](https://github.com/awaitstep/awaitstep/commit/7ec895e494a572f73fa34694c0ec8bcbfc2aed24))
* refuse a sleep duration or wait timeout Cloudflare would misread ([0dc50b0](https://github.com/awaitstep/awaitstep/commit/0dc50b0d8c8030a55f2f1f0860d559a8b7eb8209))
* refuse an inline break or continue that reaches no loop ([fb4ba9c](https://github.com/awaitstep/awaitstep/commit/fb4ba9c0953018938293332cdfa2a25e29fe5814))
* refuse inline steps that declare too many names, and stop generating past 25 MB ([5911cc1](https://github.com/awaitstep/awaitstep/commit/5911cc112e3dd3655b2625d71c69bbc5900d0de1))
* reserve the names a join's function binds ([d0414f4](https://github.com/awaitstep/awaitstep/commit/d0414f472953b5c98c2d819341982d26a86731ce))
* run steps where branches and blocks meet in the place the canvas draws them ([fa88098](https://github.com/awaitstep/awaitstep/commit/fa88098b0cb32a1bdb3208ac2e1603b17691c190))
* show a duration a save refuses as text, and flag every duration in the editor ([343e454](https://github.com/awaitstep/awaitstep/commit/343e454693631b918473d449cb574d21afbf2b0d))
* show a parallel on the run canvas as done once its paths settle ([be40437](https://github.com/awaitstep/awaitstep/commit/be40437c379027c549ba62478a03644a32a6f979))
* show each time-zone schedule's Cloudflare triggers in the Schedule tab ([7b0bef7](https://github.com/awaitstep/awaitstep/commit/7b0bef7763fb7d95a19bb4c40842eb776d2d0f70))
* show no duration for a function run that was not measured ([42f7642](https://github.com/awaitstep/awaitstep/commit/42f7642602a503ce9fdc654928985aa49a915b4b))
* show the import dialog's error once below both file cards ([bc13570](https://github.com/awaitstep/awaitstep/commit/bc135708f5738270f9a7689afd4ffc85bbf621c9))
* turn off Call when a function has no URL to call, and say why ([d2b4d42](https://github.com/awaitstep/awaitstep/commit/d2b4d425aef3b7ee6fe86a740a14e6e27dd979cd))
* type the local dev request body for Hono 5 ([78b3158](https://github.com/awaitstep/awaitstep/commit/78b3158a13903224df92cd4a9245de14d1d0b362))
* wait for a called workflow until "Give up after" passes ([518ddd2](https://github.com/awaitstep/awaitstep/commit/518ddd2989ded3d58ed81dd7f8165180d02f882e))
* write no carry-on marker after shared nodes that always end the run ([762c95f](https://github.com/awaitstep/awaitstep/commit/762c95fc14d4fb0a2cab0843c48558ed857d9414))


### Maintenance

* turn off agent skills from @tanstack/react-router ([5e3bf31](https://github.com/awaitstep/awaitstep/commit/5e3bf3196b643eee25e636db5a51e7ef96990a7e))

## [2.0.0](https://github.com/awaitstep/awaitstep/compare/v1.4.14...v2.0.0) (2026-12-16)

Built from the beta releases: [2.0.0-beta.0](https://github.com/awaitstep/awaitstep/releases/tag/v2.0.0-beta.0), [2.0.0-beta.1](https://github.com/awaitstep/awaitstep/releases/tag/v2.0.0-beta.1), [2.0.0-beta.2](https://github.com/awaitstep/awaitstep/releases/tag/v2.0.0-beta.2), [2.0.0-beta.3](https://github.com/awaitstep/awaitstep/releases/tag/v2.0.0-beta.3), [2.0.0-beta.4](https://github.com/awaitstep/awaitstep/releases/tag/v2.0.0-beta.4).

## [2.0.0-beta.4](https://github.com/awaitstep/awaitstep/compare/v2.0.0-beta.3...v2.0.0-beta.4) (2026-12-16)


### Bug Fixes

* name nodes that aren't installed and send Code to the marketplace ([9215e19](https://github.com/awaitstep/awaitstep/commit/9215e1908b32a08e763166ff5af445ccd14fcde1))
* resolve #awaitstep/cloudflare in the files Code shows ([3cf7b8a](https://github.com/awaitstep/awaitstep/commit/3cf7b8ad89f04910bae7b69cdfa9e8e489e82cba))

## [2.0.0-beta.3](https://github.com/awaitstep/awaitstep/compare/v2.0.0-beta.2...v2.0.0-beta.3) (2026-12-15)


### Bug Fixes

* type declared bindings in the generated Env and refuse binding name clashes ([ce04c64](https://github.com/awaitstep/awaitstep/commit/ce04c642d64451055d8972cf77a51463beeb3fe1))
* type declared bindings in the generated Env and refuse binding name clashes ([#376](https://github.com/awaitstep/awaitstep/issues/376)) ([55a5b90](https://github.com/awaitstep/awaitstep/commit/55a5b904028062b0ef2c0c4f479e82135779ff5b))

## [2.0.0-beta.2](https://github.com/awaitstep/awaitstep/compare/v2.0.0-beta.1...v2.0.0-beta.2) (2026-12-15)


### Bug Fixes

* allow JSON imports in the editor type program ([b1cf4e6](https://github.com/awaitstep/awaitstep/commit/b1cf4e6903cc077c4aa17fc0fb5c7915ca30e5e6))
* include declared env names and Env module in generated bundles ([aec85aa](https://github.com/awaitstep/awaitstep/commit/aec85aa1f77ae26f47605f7af2cee6430d5501ec))
* let Cloudflare cap sandbox containers, two at once by default ([8194dca](https://github.com/awaitstep/awaitstep/commit/8194dca09eda07a8b5ed39c96de4b55810302ffd))
* reject duplicate binding kinds in runtime resources ([03b3025](https://github.com/awaitstep/awaitstep/commit/03b3025076adf7a68101b3e742047b70cd55860c))
* run the Sandbox on Cloudflare's 1.0 SDK so a stopped session leaves no container ([95a8058](https://github.com/awaitstep/awaitstep/commit/95a805851e0bf76f7921f81526a902292f363535))
* **sdk:** stop typing values of unknown shape as unknown in generated code ([e974642](https://github.com/awaitstep/awaitstep/commit/e97464201d0b31941fa5487b30e93ace143e15b1))
* **web:** drop api key content and dialog size based on state ([a1bb6fc](https://github.com/awaitstep/awaitstep/commit/a1bb6fc51fa29fcdc993735b99c5caeee07f50ef))
* **web:** make no nonce while the web Worker loads ([e6ff625](https://github.com/awaitstep/awaitstep/commit/e6ff6257d63a0318d2e9d02d80cd2a1aa2c10577))

## [2.0.0-beta.1](https://github.com/awaitstep/awaitstep/compare/v2.0.0-beta.0...v2.0.0-beta.1) (2026-12-13)


### Bug Fixes

* **provider-cloudflare:** ask the account nothing after a deploy that put nothing on it ([aa8b486](https://github.com/awaitstep/awaitstep/commit/aa8b486640352759d29bb515c8c765049f70869c))
* **provider-cloudflare:** ask the account nothing after a deploy that put nothing on it ([9bcacd3](https://github.com/awaitstep/awaitstep/commit/9bcacd30f5fd6d61d606a46e47947fc3f6bc50ac))

## [2.0.0-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.14...v2.0.0-beta.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* AwaitStep 2.0 changes the workflow format, the API and the deploy flow. Saved workflows are converted to the new format when they load, workflows now live in projects and workspaces, and deploys are made per Cloudflare account. Self-hosted installs need Node 22.23.4 or later. The database changes run once at startup and cannot be undone, so back up first and follow "Upgrading from 1.x" in the docs.
* The Race node is removed: use Promise.race inside one step. Redeploy a workflow for its steps to run, retry and fail on their own.

### Features

* agent skill pack, so a coding agent can build workflows, functions and nodes ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* AwaitStep v2 ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* Call Workflow and Call Function pick their target and fill in its inputs ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* code workspace beside the canvas, with steps as files, an editor and a test runner ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* deploy on one page, to the Cloudflare account you choose, with roll back and take down per account ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* each step runs as its own durable step, retried twice by default ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* functions, HTTP endpoints built from the same steps as a workflow ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* inbox for notifications and invitations, and What's new ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* live run pages that show each step's output and retries as they happen ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* new dashboard with projects, workspaces, sharing, light and dark themes, and a command palette ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* node settings open beside the node, in tabs, with expressions checked as you type ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* passkeys, authenticator-app checks, and API keys that start a run with one request to /api/run ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* scripts, custom nodes and templates, versioned and shared across a project ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* self-hosting on one port, with instance settings for sign-up, organizations and features ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* test runs from the canvas or Code before you deploy ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* Trigger node for a workflow's inputs, HTTP method and cron schedules ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))


### Bug Fixes

* deployed Workers keep no paid-for Cloudflare logs unless you turn them on per workflow ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))
* steps in a loop or parallel run as steps of their own, so a restart never repeats finished work ([ede3b3b](https://github.com/awaitstep/awaitstep/commit/ede3b3b591a8160adaf332b3606224d5632234c4))

## [1.4.14](https://github.com/awaitstep/awaitstep/compare/v1.4.13...v1.4.14) (2026-05-12)


### Bug Fixes

* **web:** align @tanstack/react-start with bumped react-router ([1167f3e](https://github.com/awaitstep/awaitstep/commit/1167f3e443f83c2792bf5b95fc771c067652c437))
* **web:** use SSR-safe storage in theme-store ([d72f5e1](https://github.com/awaitstep/awaitstep/commit/d72f5e11aa6f9eae5f96606f0abaef0c94f813b6))

## [1.4.13](https://github.com/awaitstep/awaitstep/compare/v1.4.12...v1.4.13) (2026-05-12)


### Features

* **canvas:** auto-save 30s after last meaningful change ([11452f2](https://github.com/awaitstep/awaitstep/commit/11452f2712108ebc2e591386c6cf7be169a73b9b))
* **canvas:** inline step toggle — emit raw code without step.do wrap ([fefed3e](https://github.com/awaitstep/awaitstep/commit/fefed3e9d6c5968c04531a296b0cc8e4c703a19b))
* **codegen:** [@scheduled](https://github.com/scheduled) annotation with [@crons](https://github.com/crons) block ([952bb1e](https://github.com/awaitstep/awaitstep/commit/952bb1e2a74e2b118290b55cb395beb95a1a38fe))
* **provider-cloudflare:** expose observability sub-controls in deploy UI ([a5d74ca](https://github.com/awaitstep/awaitstep/commit/a5d74cafc4dc399a1567150e2eba1e7e8b48ba42))
* **web:** allow overriding IR kind during import ([c9f4f98](https://github.com/awaitstep/awaitstep/commit/c9f4f98976dc2c7ed76e1b9bc414bc9a8daca5c8))


### Bug Fixes

* **canvas:** responsive editor toolbar header ([dde6a1f](https://github.com/awaitstep/awaitstep/commit/dde6a1f69c89b8f4573c94a22a220689ac6aec44))
* **codegen:** emit inline step body raw, no IIFE wrap ([25d7b95](https://github.com/awaitstep/awaitstep/commit/25d7b95ce67870cb95319bce8cb9945fa680450c))
* **codegen:** follow container `then` edge in chain walker ([9c54eaf](https://github.com/awaitstep/awaitstep/commit/9c54eafb6fd914fcb680977ce1e79e4f1c877714))
* **codegen:** return last bound variable from parallel/race branches ([ebff8a3](https://github.com/awaitstep/awaitstep/commit/ebff8a36b68b41666c6714d97791c170b3b5093a))
* observability toggle generates legacy Logpush flag instead of Workers Logs & Traces ([973c48f](https://github.com/awaitstep/awaitstep/commit/973c48f14dd1d793483a3247b3ba6ac42a08a883))
* **provider-cloudflare:** auto-export result-producer node types in scripts ([03d3a8a](https://github.com/awaitstep/awaitstep/commit/03d3a8a01875926aad877fefaa278bdb1e715ba4))
* **provider-cloudflare:** link Worker dashboard URL to /production view ([478b718](https://github.com/awaitstep/awaitstep/commit/478b718cdd0481be38a408554cbbebb247650b4a))


### Refactoring

* **web:** render nested config fields with visibility + Advanced disclosure ([796867e](https://github.com/awaitstep/awaitstep/commit/796867eb7cf61c79bae728691fc2b82e34582f2e))

## [1.4.12](https://github.com/awaitstep/awaitstep/compare/v1.4.11...v1.4.12) (2026-05-03)


### Features

* **canvas:** add sub_script node for script-to-script calls via service binding ([7311a1a](https://github.com/awaitstep/awaitstep/commit/7311a1ae0c26d6bd6d2486e0c619895f0596c1da))
* **canvas:** add sub_script node for script-to-script calls via service binding ([1562366](https://github.com/awaitstep/awaitstep/commit/156236696eda5fb61d43d94f4f8bc412682856c6))
* **canvas:** bindings panel "+ Consume" button + producer/consumer queue alignment ([5d8a044](https://github.com/awaitstep/awaitstep/commit/5d8a0444f086796b51cdb64f13de2173daf0dee3))
* **codegen:** add annotation parser for @fetch/[@queue](https://github.com/queue) declarations ([ee465bf](https://github.com/awaitstep/awaitstep/commit/ee465bfc48b72a6a0be4c60b9dedbf283934b204))
* **codegen:** annotated multi-handler workers ([@fetch](https://github.com/fetch), [@queue](https://github.com/queue), [@config](https://github.com/config)) ([4451c54](https://github.com/awaitstep/awaitstep/commit/4451c547a014e53887e07ee58bba712608dd8487))
* **codegen:** default trigger code uses [@fetch](https://github.com/fetch) annotation scaffolding ([a4db7c9](https://github.com/awaitstep/awaitstep/commit/a4db7c96d72a0c31705d8a3523ad921687e357c4))
* **codegen:** inline [@config](https://github.com/config) block for per-queue consumer settings ([4c8b898](https://github.com/awaitstep/awaitstep/commit/4c8b8988958b07a62170eb6477719abd20f546e0))
* **codegen:** wire annotation parser into generate-script ([15b8dde](https://github.com/awaitstep/awaitstep/commit/15b8ddec9808bc8b59af832c5371274c09ca3c28))
* **codegen:** wire annotation parser into generate-workflow ([027c575](https://github.com/awaitstep/awaitstep/commit/027c575d51eeb488af272d6ad17b90b8cf151872))
* **config:** add queueConsumers field to deployment config schema ([7cc6eb7](https://github.com/awaitstep/awaitstep/commit/7cc6eb7e8f60facc56ef4210f54f6a1bfa08107f))
* **provider-cloudflare:** emit queues.consumers from [@queue](https://github.com/queue) annotations ([5a74f5e](https://github.com/awaitstep/awaitstep/commit/5a74f5e738b2e2f9e305856b85021c30296ff33f))


### Bug Fixes

* **canvas:** allow branch nodes with a single branch ([01ebef2](https://github.com/awaitstep/awaitstep/commit/01ebef2689f25e30005be03c39f51220d3403e75))
* **canvas:** allow branch nodes with a single branch ([30ffe78](https://github.com/awaitstep/awaitstep/commit/30ffe788deab05741e2e06b55a4daef471518593))
* **canvas:** allow single-branch and post-branch continuation ([3357c6a](https://github.com/awaitstep/awaitstep/commit/3357c6a3d63be68f3a60c61d8436cc465bc01bd1))
* **canvas:** allow single-branch and post-branch continuation ([ecdad77](https://github.com/awaitstep/awaitstep/commit/ecdad77c92e880434957ce9a89d7779df28c8897))
* **codegen:** normalize queue names to CF validation rules ([6905265](https://github.com/awaitstep/awaitstep/commit/6905265f43417b1a9c9f35e792a7e6115f5d39f8))
* **codegen:** normalize queue names to CF validation rules (lowercase + hyphens) ([0f49e2a](https://github.com/awaitstep/awaitstep/commit/0f49e2a5e037af3f6476c0acd41c529de18ed2ae))

## [1.4.11](https://github.com/awaitstep/awaitstep/compare/v1.4.10...v1.4.11) (2026-05-02)


### Bug Fixes

* **api:** source triggerCode from workflow row, drop duplicate from deployment config ([d22b4e3](https://github.com/awaitstep/awaitstep/commit/d22b4e3d8319adaa407dbbe92b7593263bc14b2b))
* **api:** source triggerCode from workflow row, drop duplicate from deployment config ([f56377c](https://github.com/awaitstep/awaitstep/commit/f56377c6464ebbec34bad7850f1b323a5dcfe085))
* **deploy:** surface user-code syntax errors instead of silent success ([d9475b4](https://github.com/awaitstep/awaitstep/commit/d9475b4e55e526285d5a4a0f92856dcc572ccde4))
* **deploy:** surface user-code syntax errors instead of silent success ([0b31922](https://github.com/awaitstep/awaitstep/commit/0b319221bcb771511ad45f5c23d26e925f9b2dfa))
* **ir:** allow event/env/trigger as reserved expression refs ([a6b0a34](https://github.com/awaitstep/awaitstep/commit/a6b0a34ec57f3cf475b001775b8e4adddcc0a203))
* **provider-cloudflare:** clean up loop codegen — drop dead counter and IIFE ([73dcff4](https://github.com/awaitstep/awaitstep/commit/73dcff4e21add1cee34e5708adcdeb706cf630b2))
* **provider-cloudflare:** drop redundant IIFE in parallel/race script mode ([4a8251d](https://github.com/awaitstep/awaitstep/commit/4a8251d0004062f4b24012c0223acde0551a4fae))
* **provider-cloudflare:** flatten http_request script-mode codegen ([486b8cb](https://github.com/awaitstep/awaitstep/commit/486b8cb052c692cfbcac50144e5b1064ab9ffdbd))
* **sandbox:** pin wrangler to v4.82.2 and call binary directly ([5383285](https://github.com/awaitstep/awaitstep/commit/53832855f702815068ece852fada8b65b95bfd1e))
* **sandbox:** pin wrangler to v4.82.2 and call binary directly ([223ea64](https://github.com/awaitstep/awaitstep/commit/223ea646c8d1e8a8e0fce797f33a66fe751ee447))
* script-mode codegen cleanup (validator + IIFE removal + loop counter) ([8749a32](https://github.com/awaitstep/awaitstep/commit/8749a325994ea38fa7a2c9c6dfce30bcf05df111))

## [1.4.10](https://github.com/awaitstep/awaitstep/compare/v1.4.9...v1.4.10) (2026-04-26)


### Features

* add fromAlias to direct-mail node (v1.0.1) ([df98745](https://github.com/awaitstep/awaitstep/commit/df9874520a37c41b026534bddea2698f7d6ea100))
* add fromAlias to direct-mail node (v1.0.1) + version-node skill ([0c03111](https://github.com/awaitstep/awaitstep/commit/0c03111b6669c2a4218249e31e418249fc616ad6))
* **api:** expose kind on workflow create; reject script trigger; thread kind through deploy ([7baa438](https://github.com/awaitstep/awaitstep/commit/7baa438796c23146ca016e9248d3cdaf4e78a2c8))
* **provider-cloudflare:** dispatch deploy on kind across adapter, wrangler, deploy, local dev ([58cfa86](https://github.com/awaitstep/awaitstep/commit/58cfa861028f44797ae45d3cf41c992744290afd))
* **provider-cloudflare:** implement generateScript for fetch-only workers ([4f21f5a](https://github.com/awaitstep/awaitstep/commit/4f21f5a6efbdabbfeb31c531a735fc0eb68263b0))
* scripts primitive — fetch-only Worker artifact kind ([42a91d9](https://github.com/awaitstep/awaitstep/commit/42a91d9c7dc1144f24685313976b190ece80e40c))
* scripts primitive — fetch-only Worker artifact kind ([#160](https://github.com/awaitstep/awaitstep/issues/160)) ([e0efe06](https://github.com/awaitstep/awaitstep/commit/e0efe064deadfcf8c4e2cba0a9bedf80a7b64065))
* **web:** expose script creation, canvas filtering, and kind-aware editor ([c64793c](https://github.com/awaitstep/awaitstep/commit/c64793c8628fecb29cf9ea176454e7e8b32163c7))


### Bug Fixes

* imports and docs expression rendering ([b2ba782](https://github.com/awaitstep/awaitstep/commit/b2ba7821c7db84ba0536abb1f3d13995fbe0c74e))
* **ir:** export script-incompatible node set; allow legacy IRs without kind ([7b56ed2](https://github.com/awaitstep/awaitstep/commit/7b56ed27300c74def8cdca8fb042e0975ad8abee))
* **provider-cloudflare:** polish per-node generators for script mode ([600acf9](https://github.com/awaitstep/awaitstep/commit/600acf903412afe5dbd4075e777710ca349fd060))
* **provider-cloudflare:** upload secrets via wrangler secret bulk ([608e13a](https://github.com/awaitstep/awaitstep/commit/608e13ac834749fd00f41c126d4e613225544b6b))
* **provider-cloudflare:** upload secrets via wrangler secret bulk ([0c1633e](https://github.com/awaitstep/awaitstep/commit/0c1633e81ac79e5900374854c7a1d35b83bf27d5))
* **provider-cloudflare:** upload secrets via wrangler secret bulk ([fedd3e8](https://github.com/awaitstep/awaitstep/commit/fedd3e8f5c1bd7004073c4b82d97336da707e73e))
* **web:** block script-incompatible nodes at publish-time validation ([7a3dc97](https://github.com/awaitstep/awaitstep/commit/7a3dc978429bc4cc13bd53bcf2ae8812b76d0297))
* **web:** expose Function creation from the dashboard New button ([f25ae7e](https://github.com/awaitstep/awaitstep/commit/f25ae7e767f0558491dfc91c0446d9a7ed295584))
* **web:** script-kind support in import + dashboard New dropdown ([cf2928a](https://github.com/awaitstep/awaitstep/commit/cf2928a368958f86835349b457b003e443351aa0))
* **web:** support script kind in import and duplicate flows ([3a123b0](https://github.com/awaitstep/awaitstep/commit/3a123b097b7ef3ad25a58e306ae69d59dfa9a4d6))


### Refactoring

* **provider-cloudflare:** split generate.ts into helpers/workflow/script modules ([6d2b1e5](https://github.com/awaitstep/awaitstep/commit/6d2b1e520f0db7e773471287d067c123c286cec8))


### Documentation

* add and update website images ([9fb19f5](https://github.com/awaitstep/awaitstep/commit/9fb19f5e71349b3a7f620405f255fc4e27112a16))
* **api-reference:** document scripts kind, constraints, fetch handler, EXPORT_ behavior ([9147251](https://github.com/awaitstep/awaitstep/commit/914725166d452447db7ca4bedd74cf1f6e7b0959))
* update Cloudflare Workers installation links ([27a6f3d](https://github.com/awaitstep/awaitstep/commit/27a6f3d45a38b30706f759fa974ed257546942ab))
* update documentation screenshots ([05834a3](https://github.com/awaitstep/awaitstep/commit/05834a3125e97f476e7fda53d14d02d4e71e6486))
* update README with marketing layout and new screenshots ([51c1398](https://github.com/awaitstep/awaitstep/commit/51c1398fcb2a590b97e5274d3e1ec4f05d5a7c2a))

## [1.4.9](https://github.com/awaitstep/awaitstep/compare/v1.4.8...v1.4.9) (2026-04-19)


### Bug Fixes

* use CF REST API for worker takedown ([81e49e6](https://github.com/awaitstep/awaitstep/commit/81e49e6e0ac687391696e809260a64e3dc36d9ce))
* use CF REST API for worker takedown instead of sandbox container ([5170e83](https://github.com/awaitstep/awaitstep/commit/5170e837673ba7cc836dd388b6d5c9f7a4562cf9))


### Documentation

* move CF deployment guide to apps/docs and enhance existing page ([931ee30](https://github.com/awaitstep/awaitstep/commit/931ee30a2b9f4df7c1ae7e6d8fa4001ea7b5c7c9))
* updated cf docs ([7fc0ef5](https://github.com/awaitstep/awaitstep/commit/7fc0ef5f7c65a3a9dc3cf63b86bc77dc9465593c))

## [1.4.8](https://github.com/awaitstep/awaitstep/compare/v1.4.7...v1.4.8) (2026-04-18)


### Features

* **account:** conditionally render connected accounts based on enabled OAuth providers ([174b581](https://github.com/awaitstep/awaitstep/commit/174b581fc34f8543e4e98a0b13ad5acfb3ccb05d))
* add 28 new registry nodes + audit fixes across all 44 nodes ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
* add base.json + overrides.json support for node versioning ([d33e6f8](https://github.com/awaitstep/awaitstep/commit/d33e6f85f503c9102e328a9499ee94ce95871b08))
* add deployment_configs table and configSnapshot column ([7a1d8a1](https://github.com/awaitstep/awaitstep/commit/7a1d8a100668401d4169c558c7a69a84e8a8ff17))
* add documentation site ([46986a4](https://github.com/awaitstep/awaitstep/commit/46986a4fb61399946e5715d06c4a4ad8889aa53d))
* add logo and update email branding ([535a4e1](https://github.com/awaitstep/awaitstep/commit/535a4e164a7bafc94e86a6e9d0f6080790331403))
* add mailgun_send_email node to registry ([#59](https://github.com/awaitstep/awaitstep/issues/59)) ([16957ef](https://github.com/awaitstep/awaitstep/commit/16957efb6f006d5ae42f754bab8b204127f6632c))
* add queryParams support to HTTP Request node ([ff40eba](https://github.com/awaitstep/awaitstep/commit/ff40eba8170c305e27ecb03da384553f3c5dcdf9))
* add request logger, fix session rate limiting, and 404 page ([13e35c3](https://github.com/awaitstep/awaitstep/commit/13e35c3701d36b2137d9b2975c936fc576d350ba))
* add VitePress documentation site ([8b4447c](https://github.com/awaitstep/awaitstep/commit/8b4447c7ebc979456783ec39456a6a64fefe846f))
* add workflow import via IR JSON paste or file upload ([d42ac9d](https://github.com/awaitstep/awaitstep/commit/d42ac9dcf6af96c3b50c4baa22bc5afc271b6bef))
* API key management UI and database migration ([0c14408](https://github.com/awaitstep/awaitstep/commit/0c144084ccdc97cc8c3f9399803d0e0d18b46b5c))
* API playground and endpoint documentation ([1a6ab24](https://github.com/awaitstep/awaitstep/commit/1a6ab24b49038a0b3e3edf4365362da601b30a6a))
* **api:** add cloudflare workers entry and wrangler config ([89cfbc4](https://github.com/awaitstep/awaitstep/commit/89cfbc43d214d54f9fdff3de62425183f41c8f19))
* **api:** API security hardening and structured logging ([4a79cab](https://github.com/awaitstep/awaitstep/commit/4a79cab7417376205b850be2494fb60f2ca74662))
* **api:** integrate sandbox deployer for CF Workers runtime ([0f27715](https://github.com/awaitstep/awaitstep/commit/0f27715c32c2108355502c24864b8db51107dc35))
* **auth:** enable user deletion and conditional magic link plugin ([2edbd3e](https://github.com/awaitstep/awaitstep/commit/2edbd3e62abb2d021d47aa42560268bc7b1e736c))
* auto-detect bindings, remove resource pages, streamline deploy ([7862a4a](https://github.com/awaitstep/awaitstep/commit/7862a4a863c90b8d818b75c2c646b9e2d5cb1097))
* auto-detect resource bindings and remove CF resource pages ([ce34197](https://github.com/awaitstep/awaitstep/commit/ce34197a1d1d53a1f49ef312cd1908ef7bc0f89c))
* auto-detect resource bindings and wire into codegen/deploy ([c60a5fb](https://github.com/awaitstep/awaitstep/commit/c60a5fba71e135956d8a866314a3818af3ec5b1e))
* build-time node registry with API endpoints ([e59dfc3](https://github.com/awaitstep/awaitstep/commit/e59dfc3c61185f48d8c9e5065deec6e9beb999e1))
* CF Sandbox deploy pipeline with dynamic CI config ([a8d3870](https://github.com/awaitstep/awaitstep/commit/a8d3870282a4debf01ea31fab8723766b9754adc))
* **ci:** add configurable sandbox timeout variables ([b589db3](https://github.com/awaitstep/awaitstep/commit/b589db335de3f98ac24c1f1eb60cb5c625aa6b28))
* **ci:** dynamic CF deploy workflow with config patching ([9444f74](https://github.com/awaitstep/awaitstep/commit/9444f7459d86cecf472b1d1daf1a0e707027b0bf))
* Cloudflare Workers deployment track and provider-agnostic deploy config ([1bbaaee](https://github.com/awaitstep/awaitstep/commit/1bbaaee3caed788aae35f004d84ff822fc2f9d71))
* cloudflare workers setup script and config templating ([9f0aa61](https://github.com/awaitstep/awaitstep/commit/9f0aa611a92cd08e0e3768cfcf2ea65800e43573))
* custom node improvements (deps, codegen, defaults, icons) ([7b1eac3](https://github.com/awaitstep/awaitstep/commit/7b1eac3765827bcc81ed4285870c0e4900c9b7e6))
* custom node template compilation for codegen ([3893b7b](https://github.com/awaitstep/awaitstep/commit/3893b7ba02ef1e05dff31b27e12c0f38f84ae7d4))
* custom nodes IR foundation and dispatch hardening ([60d6798](https://github.com/awaitstep/awaitstep/commit/60d6798a9fa1087f01727d9f171ebe27863d3271))
* custom nodes Phase 2 — registry-driven palette and schema-driven config ([2d230dd](https://github.com/awaitstep/awaitstep/commit/2d230dddbe80f675c349aab300d1cda6c6cfd2de))
* **db:** add D1 adapter and organization schema tables ([d8e7b76](https://github.com/awaitstep/awaitstep/commit/d8e7b76d8cd0579df629e7b5b1c04ed500e9eaa9))
* debounce config panel input onChange handlers ([14716ed](https://github.com/awaitstep/awaitstep/commit/14716eda9805ac059ee7eace623e20ba84660b27))
* editable trigger code in workflow settings ([7320219](https://github.com/awaitstep/awaitstep/commit/7320219917c026d963fc82221a050f6cd48c81c5))
* **email:** pre-render react-email templates at build time ([bd9a646](https://github.com/awaitstep/awaitstep/commit/bd9a6465c1e233c286b2028345337d22b94a3bb8))
* environment variable management + missing node detection ([72b8c7d](https://github.com/awaitstep/awaitstep/commit/72b8c7db4c650a2a76a82fa834ca96ce38c64de8))
* expand CF deployment config surface and add config preview ([f5e0728](https://github.com/awaitstep/awaitstep/commit/f5e0728ccc7fe7e462fefd0a5cbfe2f144f86882))
* frontend org/project context, switcher, and setup ([a0cb640](https://github.com/awaitstep/awaitstep/commit/a0cb640260a450aa6888471992cce9516a7dc3b2))
* full-screen deploy page with provider config wizard ([6eb8cfa](https://github.com/awaitstep/awaitstep/commit/6eb8cfa63b77e4481aaa4e3166aedcdd363d297d))
* HTTP query params and JSON field validation ([d01b458](https://github.com/awaitstep/awaitstep/commit/d01b458e8a28db64162d239fb0a2562f96853798))
* landing page, custom routes, and workflow fixes ([e0ead5c](https://github.com/awaitstep/awaitstep/commit/e0ead5c13d5e4a8d837deff07411014b11e525bb))
* local workflow testing with wrangler dev ([41c6bb8](https://github.com/awaitstep/awaitstep/commit/41c6bb89dbc7031b6329dc5029413aa120f1528a))
* node-author agent, /create-node skill, and authoring guide ([dd4fa79](https://github.com/awaitstep/awaitstep/commit/dd4fa797827f222b0bb73f7dc55c11430ca6af71))
* node-cli with generate command and example node ([001b551](https://github.com/awaitstep/awaitstep/commit/001b551d01bcfc3a9a346087d21c5b8f84483d31))
* npm dependency support for workflows ([dc3f022](https://github.com/awaitstep/awaitstep/commit/dc3f022086f93a82f3d721335e297b0f16167d1e))
* organizations and projects ownership model ([abe191f](https://github.com/awaitstep/awaitstep/commit/abe191f51f10fb56e42b10edf90a6914904072e6))
* persist workflow env vars to DB and load on open ([922db4a](https://github.com/awaitstep/awaitstep/commit/922db4a7d92e008e2e1b468d4bf00aeee1d2866c))
* Phase 1 audit gap implementations ([a76f1c3](https://github.com/awaitstep/awaitstep/commit/a76f1c3bbd3a6185c7ea09204d72279967fc0209))
* preview mode for codegen hides node class implementations ([5a89a56](https://github.com/awaitstep/awaitstep/commit/5a89a5600bfa2221eb78e39972b2531f8ee3a0f3))
* preview mode for codegen hides node class implementations ([b770b76](https://github.com/awaitstep/awaitstep/commit/b770b762a1c3cd9a0b36a5aa22aec17347c8000e))
* preview mode for codegen hides node class implementations ([c220b81](https://github.com/awaitstep/awaitstep/commit/c220b8188aae191781b23a574872d77c72c70340))
* preview mode for codegen hides node class implementations ([c96274d](https://github.com/awaitstep/awaitstep/commit/c96274d2a5d63121970f698c0be6d9c015de6c20))
* preview mode for codegen hides node class implementations ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
* provider-agnostic deployment config with full CF wrangler surface and new deploy page ([dd96718](https://github.com/awaitstep/awaitstep/commit/dd96718466aa3247b94c1a54ca6b16ceee101ad2))
* **provider-cloudflare:** add pluggable WranglerDeployer abstraction ([d1813d7](https://github.com/awaitstep/awaitstep/commit/d1813d75a36e9875f5b2e6fcda9dbaf4a9310c54))
* redesign homepage with handwritten hero and feature grid ([b86cd6d](https://github.com/awaitstep/awaitstep/commit/b86cd6d7dcd7023dd6ec58271f660298b90625fc))
* remote node registry with marketplace ([e2a39ea](https://github.com/awaitstep/awaitstep/commit/e2a39ea19a845551dbbc39d82ed095dd8c9483ad))
* scaffold landing page site (apps/www) ([cf27143](https://github.com/awaitstep/awaitstep/commit/cf271432712fffb4e5a400bf7f53bfa098db2b0e))
* scaffold landing page site (apps/www) ([724d0b9](https://github.com/awaitstep/awaitstep/commit/724d0b984d6b756e73013da0995de63d5985ac29))
* settings, security, onboarding, and code quality improvements ([e510d8f](https://github.com/awaitstep/awaitstep/commit/e510d8f4eaf9f174a8120c5d36573c3cf123bda3))
* smart install script with auto Caddy setup ([20c6979](https://github.com/awaitstep/awaitstep/commit/20c697963f28754ce02050539e21426ff9d6c34f))
* support SECRET_ prefix for encrypted workflow env vars ([3a9e6cc](https://github.com/awaitstep/awaitstep/commit/3a9e6ccc3903a1586a4c4144f83f4736a0344e8c))
* visual canvas and deployment v0.0.1 ([e5a2cd9](https://github.com/awaitstep/awaitstep/commit/e5a2cd9643d5f691cbfb0bf7dd0216944538b183))
* **web:** add favicon to web application ([7f6f662](https://github.com/awaitstep/awaitstep/commit/7f6f662a5c4004f6a6404b84ee7f8c23552e2089))
* **web:** add new logo and update branding colors ([087cb43](https://github.com/awaitstep/awaitstep/commit/087cb43a4cb5c50f79208f42467715f8f83fdbde))
* **web:** breadcrumb navigation and card list redesign ([b123d75](https://github.com/awaitstep/awaitstep/commit/b123d75cd00644b8526e13df4fd1a7e9216241a4))
* **web:** cloudflare workers entry with service-binding API proxy ([157ffb5](https://github.com/awaitstep/awaitstep/commit/157ffb5c28a3aae0ff5a09b30b54f759345e9bdb))
* **web:** move trigger code editor to its own overlay dialog ([dc19196](https://github.com/awaitstep/awaitstep/commit/dc19196793d3deb4665f949708b4ce48d9397234))
* workflow import/export ([7c0b7d2](https://github.com/awaitstep/awaitstep/commit/7c0b7d29cdd6bc83f90c21012d72b0d0b4e792dd))
* workflow secret envs + http body codegen fix ([00daec8](https://github.com/awaitstep/awaitstep/commit/00daec817663ec50c14823909b44bfac84d72e4c))
* workflow versioning suite ([390b12c](https://github.com/awaitstep/awaitstep/commit/390b12c2c5487d21f7bd2c0b8a973c70f6a84c0d))
* **workflow-actions:** add success toast ([148f51c](https://github.com/awaitstep/awaitstep/commit/148f51c09058e0ce73047c1a5314a838093bea42))


### Bug Fixes

* add binding detection for AI, Vectorize, Analytics Engine, Hyperdrive, Browser, and Service ([e29ede1](https://github.com/awaitstep/awaitstep/commit/e29ede13d921db7c78faa11d587a5dc0af9a06a1))
* add ca-certificates to Docker image for TLS support ([ea17e50](https://github.com/awaitstep/awaitstep/commit/ea17e5049ee65c16782049140b110d2861f64450))
* add curl to Docker image for healthcheck support ([56eacba](https://github.com/awaitstep/awaitstep/commit/56eacbae78db950b718838e473c8b609fb264469))
* add curl to Docker image for healthcheck support ([468bfed](https://github.com/awaitstep/awaitstep/commit/468bfed29039ae5aab1976ff879fe2819392118a))
* add packages:write permission to release workflow ([f03b45f](https://github.com/awaitstep/awaitstep/commit/f03b45fb98e0c9220926ed2ebf1be2514427e0c9))
* allow deleting workflow versions with existing runs/deployments ([36292b2](https://github.com/awaitstep/awaitstep/commit/36292b2b9f8049ad87001f719b2f70cb9b2b3767))
* API security hardening and dependency patches ([b47ab91](https://github.com/awaitstep/awaitstep/commit/b47ab9167ca8e5d227b72232390c21b2f5452955))
* **api:** change health check endpoint from /health to /api/health ([01aac6a](https://github.com/awaitstep/awaitstep/commit/01aac6ac64abc347acee11f84a124b8a0c830527))
* **api:** sanitize workflow name in CF API calls for run operations ([25b6180](https://github.com/awaitstep/awaitstep/commit/25b6180331c7b48d9dbbbdf15dd54c8ceb6f2b9a))
* **auth:** forward client IP headers and randomize organization slugs ([7a8f173](https://github.com/awaitstep/awaitstep/commit/7a8f173f68bf7e0c214f545b5a78e34ac71b46a3))
* baseURL init order and registry URL update ([3a71a62](https://github.com/awaitstep/awaitstep/commit/3a71a620c1a326f78c1cb6e344c078648b324a20))
* Caddy proxy, port standardization, and env cleanup ([340065d](https://github.com/awaitstep/awaitstep/commit/340065d344a2fb57080298ace8c007c1108f0359))
* canvas loading skeleton ([cc5ce14](https://github.com/awaitstep/awaitstep/commit/cc5ce14f4c20fe4227581609c1fb4a0a6fec2cf1))
* change sub-workflow node input type from expression to json ([d15a55f](https://github.com/awaitstep/awaitstep/commit/d15a55f12d78531b558b31eab2b7fb4fcf4b84d8))
* checksum mismatch in registry client ([#56](https://github.com/awaitstep/awaitstep/issues/56)) ([9466339](https://github.com/awaitstep/awaitstep/commit/94663392d0e3968b5db58e14357ae69e28e800a6))
* CI workflow formatting and bug fixes ([#58](https://github.com/awaitstep/awaitstep/issues/58)) ([9eae7c0](https://github.com/awaitstep/awaitstep/commit/9eae7c030fb241c0897f08ef64d534e7cab5ae66))
* **ci:** derive BETTER_AUTH_URL from CF_API_WORKER_URL variable ([d8952e1](https://github.com/awaitstep/awaitstep/commit/d8952e1a7e0628a90ff5cb9c12501a8a04465b72))
* **ci:** move BETTER_AUTH_URL to var and fix web worker deploy config ([80cba4f](https://github.com/awaitstep/awaitstep/commit/80cba4fc63511f7bbb3f730abc2274b6fecffa84))
* **ci:** use pnpm version from packageManager field ([025b3d3](https://github.com/awaitstep/awaitstep/commit/025b3d328bfaa9ada5feefb2614815fbaf95afcb))
* **cloudflare:** bind wrangler dev to 0.0.0.0 and remove global install ([ee78e88](https://github.com/awaitstep/awaitstep/commit/ee78e886368952d242e9d1a399cf9a0058a23d5e))
* **codegen:** rewrite env. to this.env. inside workflow run() body ([c22b6a9](https://github.com/awaitstep/awaitstep/commit/c22b6a9c87482d6f4601e94d53ae6247a8494f91))
* commit registry index.json and upgrade CI to Node 22 ([0b56dc3](https://github.com/awaitstep/awaitstep/commit/0b56dc3ed3653837d2e370ae37e906f2340ecbd1))
* **connections:** handle JSON parsing errors in credential redaction ([77e96f7](https://github.com/awaitstep/awaitstep/commit/77e96f7a24f2b8e629aad18f042d09c190f4365e))
* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([2b16a87](https://github.com/awaitstep/awaitstep/commit/2b16a8701be6c86f2995c2fa6d03fb2d02e816a6))
* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([6e585cd](https://github.com/awaitstep/awaitstep/commit/6e585cdda23293000c15cf054b9c574dd92cb322))
* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([d5d635b](https://github.com/awaitstep/awaitstep/commit/d5d635b7722f66fcfc8806405ea23beaa9f66be3))
* **deploy:** use wrangler secret put for secrets instead of .env file ([9b041c3](https://github.com/awaitstep/awaitstep/commit/9b041c354c9d50a8137f7e96998b8b21c4c92def))
* **deploy:** write .env file for wrangler and separate secrets from vars ([0795c28](https://github.com/awaitstep/awaitstep/commit/0795c28a30537e4364c04c4cc08cf0f0ae10d3d4))
* direct-mail template codegen collision ([6843c40](https://github.com/awaitstep/awaitstep/commit/6843c405ce9b166a1f016c7f148a077e537e0e0c))
* dismissable org/project dialogs with centralized guards ([701831d](https://github.com/awaitstep/awaitstep/commit/701831d1b0041f0a67878497f11defd5231b4298))
* editor panel tabs, marketplace layout, and canvas polish ([28ba73b](https://github.com/awaitstep/awaitstep/commit/28ba73b394b66d0d2cf7e09d17ce13d7f0c21f09))
* **email:** pass appUrl to magic link email template ([a5e483c](https://github.com/awaitstep/awaitstep/commit/a5e483c7fa0beb0ba3ca7db2b8b4df0fb7b30f37))
* emit http body as raw JS expression and fix template bodies ([4e809d0](https://github.com/awaitstep/awaitstep/commit/4e809d0a5c3db54316042d625a5fdfe8c471bb3d))
* enable local dev routes in all environments ([284ff2d](https://github.com/awaitstep/awaitstep/commit/284ff2d47af4ba680be7c9996b303b8bb98c032b))
* enable local dev routes in all environments ([9ea295a](https://github.com/awaitstep/awaitstep/commit/9ea295ad9b42eab9a83fd33e49a37c8e2f8dad83))
* enforce write/deploy scopes on project CRUD and run lifecycle endpoints ([fb4d80e](https://github.com/awaitstep/awaitstep/commit/fb4d80e1892350e346c9c615feeca3f6bf59dff8))
* enforce write/deploy scopes on project CRUD and run lifecycle endpoints ([440fc99](https://github.com/awaitstep/awaitstep/commit/440fc99cd3bb0cfa0043c52c1321b1b8b0339203))
* exclude _BINDING_ID env vars from wrangler and local dev ([ce22452](https://github.com/awaitstep/awaitstep/commit/ce22452840870ed03241878d3cc6a2b7f56f7dce))
* expose local dev port in Docker and update docs ([113dd64](https://github.com/awaitstep/awaitstep/commit/113dd64b6a0e1446ec5b08b8fd2fb3349cc4a69c))
* generate node.json from base + overrides during registry build ([13a2f5f](https://github.com/awaitstep/awaitstep/commit/13a2f5f92317aaa62ea5e327a239bde093a1b34e))
* generate node.json from base + overrides, update registry CI ([ef80e2b](https://github.com/awaitstep/awaitstep/commit/ef80e2bdc418fcf40b5b88c480a352026fdd9da5))
* handle non-string values in HTTP codegen JSON fields ([08dde86](https://github.com/awaitstep/awaitstep/commit/08dde86cb05efacbcfe6956ebb93c4ccacccd384))
* handle non-string values in HTTP header and query param codegen ([6907123](https://github.com/awaitstep/awaitstep/commit/6907123bb4fd924f33143234c3e543570f04b764))
* improve install.sh with interactive prompts for all config ([af165f4](https://github.com/awaitstep/awaitstep/commit/af165f439462f0571886e783408b2e9eecc09d26))
* inline code editor bypassing debounce ([#113](https://github.com/awaitstep/awaitstep/issues/113)) ([c0de9ab](https://github.com/awaitstep/awaitstep/commit/c0de9ab2e0fc28defff9193f79032d1787975ac9))
* install wrangler in Docker image for local dev support ([b420661](https://github.com/awaitstep/awaitstep/commit/b42066164d6870be77462dda90588c195d6133b9))
* install wrangler in Docker image for local dev support ([33514e4](https://github.com/awaitstep/awaitstep/commit/33514e459cb44907b66b0a68dba59f86bbc3c0c6))
* local dev cleanup, ENABLE_LOCAL_DEV gate, clipboard fallback ([0aa50bd](https://github.com/awaitstep/awaitstep/commit/0aa50bdc738b50bbe1be054bccc7579d40ff17bc))
* local dev server accessible in Docker and docs updates ([0bd1f5b](https://github.com/awaitstep/awaitstep/commit/0bd1f5b1e160bf828d9bd3127fee3776c90f5ce6))
* make landing pages responsive on mobile ([11da2d1](https://github.com/awaitstep/awaitstep/commit/11da2d12a7c43133b2bc279c731852d269c6eccf))
* make workflow export available from all surfaces ([37138c8](https://github.com/awaitstep/awaitstep/commit/37138c83cb95a7b84586617718210897cd55e334))
* **marketplace:** conditionally render dialog to fix query execution ([0a48cf0](https://github.com/awaitstep/awaitstep/commit/0a48cf02f05df42c1d9a7e49445e118ac9956034))
* move baseURL declaration before email service init ([67431e4](https://github.com/awaitstep/awaitstep/commit/67431e4d74933acbf10512a6d0ecaee68cebf641))
* navigate to workflows list after delete and codegen improvements ([7108f8b](https://github.com/awaitstep/awaitstep/commit/7108f8bd0ff4512db7234273bd9ba4a1839c1ad8))
* **node:** updated direct-mail endpoint ([f809ac1](https://github.com/awaitstep/awaitstep/commit/f809ac1b7442236149b9fc797d396c007e7a04e9))
* **org-dialog:** correct condition to close dialog when orgs exist ([ad3811e](https://github.com/awaitstep/awaitstep/commit/ad3811e280c97bd5280d88e596e83efda678788b))
* **org-dialog:** set active organization after creation for new users ([f0f7f7d](https://github.com/awaitstep/awaitstep/commit/f0f7f7d6296b339fceb845c77146e281560c9d19))
* pass workflow triggerCode to codegen and fix route pattern ([1bcf37f](https://github.com/awaitstep/awaitstep/commit/1bcf37fd010b409868059d0d9acf6ba233497d52))
* pass workflow triggerCode to codegen and fix route pattern ([fe161ac](https://github.com/awaitstep/awaitstep/commit/fe161ac68ecb5bfc540c1bbd9db0074ca93fed1b))
* patch transitive security vulnerabilities ([f102907](https://github.com/awaitstep/awaitstep/commit/f1029070c00514df1c7613e8df3c2098858d08ef))
* patch transitive security vulnerabilities via pnpm overrides ([8425f49](https://github.com/awaitstep/awaitstep/commit/8425f49f670eb1c55978b16e58444b61432ba94b))
* preserve capitalization in sub-workflow binding name ([0be9c46](https://github.com/awaitstep/awaitstep/commit/0be9c46ec69ed93f1d0df8e0db83f45569c8d29b))
* prevent invalid JSON from propagating to store in dynamic fields ([b39b102](https://github.com/awaitstep/awaitstep/commit/b39b10272e5ce34841c26cd455c780a74500cb19))
* **provider-cloudflare:** exclude binding IDs from environment variables ([188fefb](https://github.com/awaitstep/awaitstep/commit/188fefb27195b308b588afcf9323fd4b583883ef))
* proxy local dev server through Caddy reverse proxy ([26ce597](https://github.com/awaitstep/awaitstep/commit/26ce5974554541d5b2baf80ed58692b359318480))
* proxy local dev through Caddy and remove Resource Browser references ([b67ce97](https://github.com/awaitstep/awaitstep/commit/b67ce97fcfd17e08570b1f740b818655762364aa))
* proxy local dev through Caddy instead of exposing port 8787 ([5f082e9](https://github.com/awaitstep/awaitstep/commit/5f082e9a37cec963fcb69e92b81f0364e690a5e4))
* qualify outer table column in correlated subqueries ([16e6757](https://github.com/awaitstep/awaitstep/commit/16e67575ee1b5e9862542e066281155dc8fab617))
* recursive JSON codegen, DirectMail signing, and always-bump-patch versioning ([61adba8](https://github.com/awaitstep/awaitstep/commit/61adba8fdc0615aa34c75df0aa9663668d9f88ee))
* recursively resolve env expressions in nested JSON fields ([177c0b6](https://github.com/awaitstep/awaitstep/commit/177c0b6141a553ad9c6ee999cc094b027efbeeb7))
* recursively resolve env expressions in nested JSON fields for all codegen ([4660fb2](https://github.com/awaitstep/awaitstep/commit/4660fb21f72b08a7140426dbe956797f2376d0e9))
* register sub-workflow bindings in wrangler config with script_name ([d45479e](https://github.com/awaitstep/awaitstep/commit/d45479e1f6ceb4a8884bfa5c1731ef7cc6deccec))
* register sub-workflow wrangler bindings and add deploy toggles ([8e5b6d2](https://github.com/awaitstep/awaitstep/commit/8e5b6d2170b6ce68d4b5921374353f20e3af067c))
* release-please beta track and meta description ([7ff75c8](https://github.com/awaitstep/awaitstep/commit/7ff75c830abdbd196345dabdce01552f30b6aeb9))
* rename params to reqParams in direct-mail template to avoid codegen collision ([9ba9b48](https://github.com/awaitstep/awaitstep/commit/9ba9b4890dd86784cfd75e15131fb34d49686fd9))
* replace canvas spinner with layout-aware skeleton loading state ([6e7807d](https://github.com/awaitstep/awaitstep/commit/6e7807d83c6f371fdd9316e1421b7267c708a37d))
* replace localStorage with SSR-safe browser storage ([f4ab6c7](https://github.com/awaitstep/awaitstep/commit/f4ab6c753dd5510ed9774f7c2c4a2d7ab35ca766))
* replace localStorage with SSR-safe browser storage ([4529df9](https://github.com/awaitstep/awaitstep/commit/4529df942eeff0875a8e48d7875dbe99f5d0b190))
* resolve binding IDs from env vars, add nullable connection_id migration ([1b494c4](https://github.com/awaitstep/awaitstep/commit/1b494c4d14b035b8bfbc12fab57594b13e77e6ed))
* resolve Dependabot security alerts for picomatch, srvx, undici ([0db5335](https://github.com/awaitstep/awaitstep/commit/0db53356d36d26c448360fac20658a372b5ebef6))
* resolve merge conflicts from main, restore dev versions ([195198c](https://github.com/awaitstep/awaitstep/commit/195198c53b32767d55e3bf1c58ce37968e8998cf))
* responsive landing pages and sub-workflow capitalization ([97bce25](https://github.com/awaitstep/awaitstep/commit/97bce25fbe4a81c262ef71d7485781db17e9d76c))
* restore beta prerelease format (1.4.7-beta.0) ([bf1576d](https://github.com/awaitstep/awaitstep/commit/bf1576dd5cc76bb57c6e6ac0e548a0e5b7c07596))
* restore beta prerelease format (1.4.7-beta.0) and remove release-as override ([6f77a65](https://github.com/awaitstep/awaitstep/commit/6f77a656c112f31967a43a4faef52d0006525d28))
* security cleanup and persist trigger code to DB ([c55d1e5](https://github.com/awaitstep/awaitstep/commit/c55d1e5f7164c73115d02e86665b28aeea5b9e29))
* set release-please manifest to beta track and add meta description ([dbb9482](https://github.com/awaitstep/awaitstep/commit/dbb948265fb946b8878b9962853933e051d4ff52))
* **sign-in:** handle auth errors consistently across methods ([f8c665f](https://github.com/awaitstep/awaitstep/commit/f8c665f3d94d5d68824ae80512035f816a62d9fa))
* **sign-in:** replace error state with toast notifications ([6ff1eae](https://github.com/awaitstep/awaitstep/commit/6ff1eae1d9d8d1275461d054e398a2c5ee7a3b9e))
* **sign-in:** replace error state with toast notifications ([ee8ff7e](https://github.com/awaitstep/awaitstep/commit/ee8ff7ec080fdc03333b9bc883f4ff42bb30cb24))
* silence zustand persist SSR warnings with createJSONStorage ([2edafad](https://github.com/awaitstep/awaitstep/commit/2edafada6eb2cc5deeb16963d8b48d25730825d8))
* split API and web into separate servers, decouple SSL from URL ([1c1e72f](https://github.com/awaitstep/awaitstep/commit/1c1e72f4f7a84efa0b2f8a28a660b12177740fbb))
* SSR server config falls back to PORT env for Docker ([cc81318](https://github.com/awaitstep/awaitstep/commit/cc813183f2ab0c0aed0e9d24e7efad80cc1c98a3))
* standardize API port to 8080 across dev and production ([2193ec4](https://github.com/awaitstep/awaitstep/commit/2193ec4b3d1abb274638e81ba74838f665467d4f))
* stop React Flow from intercepting keyboard events in side panels ([4525fad](https://github.com/awaitstep/awaitstep/commit/4525fadb4b853a221f84ec0c251945b6bfb786d9))
* sub-workflow wrangler bindings and deploy dialog toggles ([ba70b4c](https://github.com/awaitstep/awaitstep/commit/ba70b4c7d537062123837ab6f1240d315b2ebe7e))
* switch Docker base to node:22-slim for workerd compatibility ([24403ea](https://github.com/awaitstep/awaitstep/commit/24403eaccee9a77e8a955e3d20db06c2d642d1b7))
* switch parallel node codegen from Promise.all to Promise.allSettled ([c896916](https://github.com/awaitstep/awaitstep/commit/c8969166c98d8c0d3a3edd18dec53eb81dc4ccea))
* triggerCode codegen, security patches, and workflow fixes ([8b1084d](https://github.com/awaitstep/awaitstep/commit/8b1084dcaaa2a07ea182efa3a75918d2288523d9))
* uninstall UI bug, brand icons, remove local resend node ([#57](https://github.com/awaitstep/awaitstep/issues/57)) ([0788fc3](https://github.com/awaitstep/awaitstep/commit/0788fc3e3f45f7473ac4addcddc5442355e6cb55))
* update canvas bindings panel with new binding type icons and detection ([348ba93](https://github.com/awaitstep/awaitstep/commit/348ba930055332468b886d97d59c584a4e297f63))
* use always-bump-patch versioning and override next release to 1.4.6 ([0dbe751](https://github.com/awaitstep/awaitstep/commit/0dbe751d7ae3d371322880a3cc67989dccf62c6d))
* use always-bump-patch versioning and override next release to 1.4.6 ([8396d89](https://github.com/awaitstep/awaitstep/commit/8396d8959e6327d1a729746379d75facc7074470))
* use always-bump-patch versioning and override next release to 1.4.6 ([beaa46d](https://github.com/awaitstep/awaitstep/commit/beaa46de19d9214dd379832ea1fed2413ca2a506))
* use class_name in sub-workflow wrangler bindings ([2c9a7dd](https://github.com/awaitstep/awaitstep/commit/2c9a7dd520c4c4e1c653352cfa02c7b5b72d36ca))
* use container IP for local dev URL in self-hosted environments ([a4dd2d5](https://github.com/awaitstep/awaitstep/commit/a4dd2d5dfe14a24cd64071e36b51f905c8777241))
* use debounced value and handler in inline code editor ([cd972c8](https://github.com/awaitstep/awaitstep/commit/cd972c85ef1616114f105aba9fa1266973ee9d99))
* use loader instead of beforeLoad for local dev flag ([ba6f5d4](https://github.com/awaitstep/awaitstep/commit/ba6f5d4136b8d3c79dcb25ff44bb667bb1e8edd2))
* use region-specific endpoint for DirectMail API ([0138f46](https://github.com/awaitstep/awaitstep/commit/0138f4655eff1559ff6e2fcd01e92d5ea0fc3f09))
* use region-specific endpoint for DirectMail API ([82f8392](https://github.com/awaitstep/awaitstep/commit/82f8392bd994ecbf11bdcb96b7dbc7ab1d378843))
* use relative URLs for auth client in Docker builds ([32798df](https://github.com/awaitstep/awaitstep/commit/32798df21a6588aa14b9588dd09aad95ce4702a1))
* use valid category values in node definitions ([#62](https://github.com/awaitstep/awaitstep/issues/62)) ([415972a](https://github.com/awaitstep/awaitstep/commit/415972aec8225fa3943d047d22b9a52db872d458))
* wait for wrangler IP lines before returning local dev URL ([0790b46](https://github.com/awaitstep/awaitstep/commit/0790b4647dbd1c4ee61d8a597f4de1bd4d4fd9e3))
* **web:** add back navigation arrow to workflow detail layout ([0d3c9db](https://github.com/awaitstep/awaitstep/commit/0d3c9db60d81428172b8a8712f596dea181102cd))
* **web:** add label editing for branch conditions ([24e5be2](https://github.com/awaitstep/awaitstep/commit/24e5be2526258d0e88148e0eeb432834ef1b4488))
* **web:** correct fillOpacity JSX attribute in logo component ([8f15dc5](https://github.com/awaitstep/awaitstep/commit/8f15dc5afd7ba74c88e94cafd4086583720275d9))
* **web:** defer CodeEditor mount in settings to prevent flash ([79d6f6f](https://github.com/awaitstep/awaitstep/commit/79d6f6f80ed3a4a2d61acbba0a2b53341820e4d5))
* **web:** eagerly import WorkflowSettings to eliminate toggle flash ([19319ae](https://github.com/awaitstep/awaitstep/commit/19319ae671df5fa3d67c3d930c89afc647aed7d9))
* **web:** invalidate workflows query after creating a new workflow ([d62c2d0](https://github.com/awaitstep/awaitstep/commit/d62c2d00b68522ea705d04a2158881bbc775af34))
* **web:** isolate trigger code editor into lazy-loaded component ([e2ffb5b](https://github.com/awaitstep/awaitstep/commit/e2ffb5bf8cc37b5e26891dcf55c8c9937813faeb))
* **web:** lazy-load code editor in workflow settings to prevent flash ([4a0aef3](https://github.com/awaitstep/awaitstep/commit/4a0aef32384388836ead36497daf3f102e6ba1b1))
* **web:** lazy-load WorkflowSettings to prevent flash on toggle ([cd53ce2](https://github.com/awaitstep/awaitstep/commit/cd53ce2db3ac7598757b0ba24544eefe3c2855f8))
* **web:** make Workflows breadcrumb clickable and show workflow ID ([5690075](https://github.com/awaitstep/awaitstep/commit/569007578ac6b473d554e0cdba05be41c20c2d12))
* **web:** move back link to content area matching run detail style ([bf4af03](https://github.com/awaitstep/awaitstep/commit/bf4af03a5a0e2d7ec47f5b1e1eef5d18fc05ae2d))
* **web:** point Workflows breadcrumb to /workflows ([6fa7b5c](https://github.com/awaitstep/awaitstep/commit/6fa7b5c0ce22a09764794137d6bc883f7ef87dc8))
* **web:** replace CodeEditor with textarea for trigger code ([fb3d9b9](https://github.com/awaitstep/awaitstep/commit/fb3d9b95e759c0f844ccfe6620641f3fb7984cb0))
* **web:** reset only non-canvas state when switching workflows ([7d3fbdc](https://github.com/awaitstep/awaitstep/commit/7d3fbdcfce72a06171073ea4545eaf48af6320ca))
* **web:** reset workflow state when switching between workflows ([8facc0d](https://github.com/awaitstep/awaitstep/commit/8facc0dee31c6e136ddff057e3b8e17551299d99))
* **web:** use breadcrumb nav for workflow detail pages ([8e33397](https://github.com/awaitstep/awaitstep/commit/8e3339773ea8cca694370147aea3662827552c75))
* **web:** use breadcrumb nav on run detail page ([34a4c57](https://github.com/awaitstep/awaitstep/commit/34a4c57f54019437c8be3e9610d7e724718c3d64))
* **web:** use CSS truncate for workflow ID breadcrumb ([5e7ccb5](https://github.com/awaitstep/awaitstep/commit/5e7ccb5e10031d2e2d681636ab56e8bbac2ee25f))
* **web:** use eager CodeEditor import in workflow settings ([b23b307](https://github.com/awaitstep/awaitstep/commit/b23b3074f313db531ca09f10c4b642ab11df7ca4))
* **web:** use router.history.back() and place back link above tabs ([4ce2faa](https://github.com/awaitstep/awaitstep/commit/4ce2faa7fe760f81f262794e31aeb2e976a0cc6a))
* workflow secret envs + http body codegen fix ([c05734d](https://github.com/awaitstep/awaitstep/commit/c05734d21f67f54673585d9d5a7b44c0eb9c8d95))
* **workflow-store:** add default description field to workflow state ([ac8675d](https://github.com/awaitstep/awaitstep/commit/ac8675d22df5393f052f3eeb3e050b62d193873a))


### Refactoring

* add deployment config schema contract to WorkflowProvider ([0bbc3fb](https://github.com/awaitstep/awaitstep/commit/0bbc3fb1bfd5ea890e8b148ae98cb02715cda2b3))
* add floating bindings panel, remove manual binding UI and input params ([a88c243](https://github.com/awaitstep/awaitstep/commit/a88c2439d0a374e50fb0d29cd939c1ec78ae908f))
* **api:** split fs-based node registry loader from pure builder ([ac84f16](https://github.com/awaitstep/awaitstep/commit/ac84f16926b37b759ff11f900b38989e8ff8c8eb))
* class-based codegen for custom nodes + docs ([#70](https://github.com/awaitstep/awaitstep/issues/70)) ([1983c11](https://github.com/awaitstep/awaitstep/commit/1983c1102ca8b5c9cceb49db85ef2ef30e3d121e))
* data flow architecture, dashboard split, and cleanup ([ece826e](https://github.com/awaitstep/awaitstep/commit/ece826ed01521822bf7097e8d99155513ff8c4f9))
* decompose page components into sub-components ([bc2e3ad](https://github.com/awaitstep/awaitstep/commit/bc2e3ad2bd309489c448e228d926418c3c5767bb))
* **direct-mail:** replace SDK with direct HTTP API calls ([76fbabb](https://github.com/awaitstep/awaitstep/commit/76fbabbf7cf13cbcb4efe1849936b361ff203e24))
* drop generatedCode from workflow_versions ([e809ea3](https://github.com/awaitstep/awaitstep/commit/e809ea301f4cb8696d1b2d86e616044174228b6c))
* extract canvas route logic into hooks and utils ([f8349d3](https://github.com/awaitstep/awaitstep/commit/f8349d34c7e6c4bbb4ee46cd05a226daf5ad97b4))
* extract deploy dialog into hook, util, and sub-views ([97eb14f](https://github.com/awaitstep/awaitstep/commit/97eb14fb6631014f4cdce741ce1152569c51424e))
* extract query client setup into dedicated modules ([312b663](https://github.com/awaitstep/awaitstep/commit/312b663e2e4917f1849366a07c249b1ac7675f45))
* extract static wrangler base config from dynamic generation ([0db0ed0](https://github.com/awaitstep/awaitstep/commit/0db0ed0aa5c2daaf90f328e754e9b59214ab5c2d))
* extract workflow hydration and derivation functions ([09ae4e3](https://github.com/awaitstep/awaitstep/commit/09ae4e3fcbf4fe95d88a0f47764f1e5b89bbcb25))
* extract workflow save/deploy logic into hook ([de3541c](https://github.com/awaitstep/awaitstep/commit/de3541c49868b087dabf37436e1b34af2ed34c0b))
* frontend design polish and self-explanatory UX ([f2dcbc5](https://github.com/awaitstep/awaitstep/commit/f2dcbc5d76b4a1a1ab41eb3d246fa6e4daa7a3a5))
* improve frontend design, readability, and self-explanatory UX ([d3e403d](https://github.com/awaitstep/awaitstep/commit/d3e403d6a7aa8eac8799a35d6ae5ee40086544d7))
* make worker package name configurable via APP_NAME env var ([0a01583](https://github.com/awaitstep/awaitstep/commit/0a01583fd542c9514d38154ecdf3d31d8f548319))
* migrate useBlocker to non-deprecated API ([061f158](https://github.com/awaitstep/awaitstep/commit/061f1583429606a39ec20f52969aac53364fd2bf))
* remove self-hosted Cloudflare connection flow ([8d7a45d](https://github.com/awaitstep/awaitstep/commit/8d7a45d779c51efa725a3ee30e80d47549c36f74))
* **router:** restructure routes by moving env-vars out of resources ([96161b6](https://github.com/awaitstep/awaitstep/commit/96161b638d47e9f34124984fa008798c05d2e973))
* service-level nodes, tests, and production fixes ([#61](https://github.com/awaitstep/awaitstep/issues/61)) ([d5ff7fa](https://github.com/awaitstep/awaitstep/commit/d5ff7faee005ee62684fe3d27eb4aa9316d0f619))
* slim down canvas route to thin orchestrator ([2902ee2](https://github.com/awaitstep/awaitstep/commit/2902ee280a43815aa8c9da10922189dbcffdba4f))
* split canvas route into sub-components ([4c1692f](https://github.com/awaitstep/awaitstep/commit/4c1692f907bf8ca8eeca88605e7b9844a28bfb10))
* standardize Zustand store access patterns ([8256836](https://github.com/awaitstep/awaitstep/commit/8256836a0a9d0f894280deacad45ec70ddb3e093))
* stateless local dev with shared workflow preparation ([fa90e73](https://github.com/awaitstep/awaitstep/commit/fa90e73f5970fcc490353fd25c8b3c0095e24fb0))
* **ui:** adjust error display and placeholder contrast ([b8e5022](https://github.com/awaitstep/awaitstep/commit/b8e5022d7be0dd9722cfd8f44a1ea88bc590c534))
* unified node model — all nodes follow NodeDefinition spec ([c015dd2](https://github.com/awaitstep/awaitstep/commit/c015dd299f578b15274bb0b04c22794c58440fa0))
* use npx wrangler instead of resolving wrangler binary ([2405511](https://github.com/awaitstep/awaitstep/commit/2405511f5aaa9ee3feedeea84164cd8cc5e6ad5a))
* **web:** move Entry button from toolbar to code preview header ([60b5be4](https://github.com/awaitstep/awaitstep/commit/60b5be47c6ecad310bb78e3d5b68b14875e416ec))
* **web:** simplify local dev hook and remove unused UI elements ([98d2a34](https://github.com/awaitstep/awaitstep/commit/98d2a34d060d2ad3dc4ae3f60daa7716bc1e236e))
* wire deploy pipeline to use deployment configs ([3cf5efc](https://github.com/awaitstep/awaitstep/commit/3cf5efce200ddebeb72e0c123bfa203b8cc55411))


### Performance

* replace vite-tsconfig-paths plugin with native resolve.tsconfigPaths ([7037ead](https://github.com/awaitstep/awaitstep/commit/7037ead66efdb62e420234536ef71b7c15e434cc))
* replace vite-tsconfig-paths with native Vite 8 resolution ([940032a](https://github.com/awaitstep/awaitstep/commit/940032a74872cfed113abb0b08122224c3c2de64))


### Documentation

* add AI usage policy ([ee9adb0](https://github.com/awaitstep/awaitstep/commit/ee9adb095c67a82df560c4769eb9647a1bc04244))
* add Claude Code project rules ([99ee603](https://github.com/awaitstep/awaitstep/commit/99ee603c0a12eaa89e7dcf4d0f82659e0dd97729))
* add comprehensive Cloudflare deployment guide ([42d45da](https://github.com/awaitstep/awaitstep/commit/42d45da91a15ff924b5842b1893e52d056a95bb5))
* add security policy ([6abb65e](https://github.com/awaitstep/awaitstep/commit/6abb65ea266c862c7096a5706e061d52ea09ac15))
* add security policy and AI usage policy ([cad6907](https://github.com/awaitstep/awaitstep/commit/cad69076ca9635685377ef2204ece642a0836008))
* add security policy, AI usage policy, and PR AI disclosure ([fd7cc68](https://github.com/awaitstep/awaitstep/commit/fd7cc68d8c50a55d5ea39e985e8cdfdce90a2507))
* fix 17 factual inconsistencies across all documentation ([60e4493](https://github.com/awaitstep/awaitstep/commit/60e44933a4ae6881497259e049847fd926af9e00))
* fix 27 factual inconsistencies across all documentation ([93ff89d](https://github.com/awaitstep/awaitstep/commit/93ff89d201b1664fadabea29663b5343c767fc63))
* fix factual errors in setup, contributing, and getting started guides ([12d2fe3](https://github.com/awaitstep/awaitstep/commit/12d2fe3382d442b779621f456b1287d4cd387ab6))
* link policies from README, CONTRIBUTING, and PR template ([ef967c9](https://github.com/awaitstep/awaitstep/commit/ef967c974e1ad7b4939c0e428d4f7d655a883f6d))
* rewrite README as feature-focused landing page ([6d85242](https://github.com/awaitstep/awaitstep/commit/6d85242aae9bab633952e14b60669097255f56cf))
* rewrite README as feature-focused landing page ([49923ee](https://github.com/awaitstep/awaitstep/commit/49923ee7b77898df947e6c4a5cc6e08fe27c92c1))
* update architecture, add custom nodes and compilation docs ([f92afc3](https://github.com/awaitstep/awaitstep/commit/f92afc3a7eb3fa213ce1418f771108704402502a))
* update architecture, READMEs, and changelog for recent features ([b4cc151](https://github.com/awaitstep/awaitstep/commit/b4cc151015b5faae4888825367b44cd1bfa539d4))
* update documentation ([5e8d086](https://github.com/awaitstep/awaitstep/commit/5e8d0862fd29b862c235817cf321bdf75410c858))
* update repository URLs from awaitstep.dev to awaitstep ([84080a4](https://github.com/awaitstep/awaitstep/commit/84080a48ca824d5a74a8fe2cfb44deaa7d315be5))

## [1.4.6](https://github.com/awaitstep/awaitstep/compare/v1.4.5-beta.0...v1.4.6) (2026-04-12)


### Features

* add queryParams support to HTTP Request node ([ff40eba](https://github.com/awaitstep/awaitstep/commit/ff40eba8170c305e27ecb03da384553f3c5dcdf9))
* HTTP query params and JSON field validation ([d01b458](https://github.com/awaitstep/awaitstep/commit/d01b458e8a28db64162d239fb0a2562f96853798))


### Bug Fixes

* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([2b16a87](https://github.com/awaitstep/awaitstep/commit/2b16a8701be6c86f2995c2fa6d03fb2d02e816a6))
* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([6e585cd](https://github.com/awaitstep/awaitstep/commit/6e585cdda23293000c15cf054b9c574dd92cb322))
* correct DirectMail percentEncode to match Alibaba Cloud RFC 3986 spec ([d5d635b](https://github.com/awaitstep/awaitstep/commit/d5d635b7722f66fcfc8806405ea23beaa9f66be3))
* direct-mail template codegen collision ([6843c40](https://github.com/awaitstep/awaitstep/commit/6843c405ce9b166a1f016c7f148a077e537e0e0c))
* handle non-string values in HTTP codegen JSON fields ([08dde86](https://github.com/awaitstep/awaitstep/commit/08dde86cb05efacbcfe6956ebb93c4ccacccd384))
* handle non-string values in HTTP header and query param codegen ([6907123](https://github.com/awaitstep/awaitstep/commit/6907123bb4fd924f33143234c3e543570f04b764))
* inline code editor bypassing debounce ([#113](https://github.com/awaitstep/awaitstep/issues/113)) ([c0de9ab](https://github.com/awaitstep/awaitstep/commit/c0de9ab2e0fc28defff9193f79032d1787975ac9))
* **node:** updated direct-mail endpoint ([f809ac1](https://github.com/awaitstep/awaitstep/commit/f809ac1b7442236149b9fc797d396c007e7a04e9))
* **org-dialog:** correct condition to close dialog when orgs exist ([ad3811e](https://github.com/awaitstep/awaitstep/commit/ad3811e280c97bd5280d88e596e83efda678788b))
* prevent invalid JSON from propagating to store in dynamic fields ([b39b102](https://github.com/awaitstep/awaitstep/commit/b39b10272e5ce34841c26cd455c780a74500cb19))
* recursive JSON codegen, DirectMail signing, and always-bump-patch versioning ([61adba8](https://github.com/awaitstep/awaitstep/commit/61adba8fdc0615aa34c75df0aa9663668d9f88ee))
* recursively resolve env expressions in nested JSON fields ([177c0b6](https://github.com/awaitstep/awaitstep/commit/177c0b6141a553ad9c6ee999cc094b027efbeeb7))
* recursively resolve env expressions in nested JSON fields for all codegen ([4660fb2](https://github.com/awaitstep/awaitstep/commit/4660fb21f72b08a7140426dbe956797f2376d0e9))
* rename params to reqParams in direct-mail template to avoid codegen collision ([9ba9b48](https://github.com/awaitstep/awaitstep/commit/9ba9b4890dd86784cfd75e15131fb34d49686fd9))
* use always-bump-patch versioning and override next release to 1.4.6 ([0dbe751](https://github.com/awaitstep/awaitstep/commit/0dbe751d7ae3d371322880a3cc67989dccf62c6d))
* use always-bump-patch versioning and override next release to 1.4.6 ([8396d89](https://github.com/awaitstep/awaitstep/commit/8396d8959e6327d1a729746379d75facc7074470))
* use always-bump-patch versioning and override next release to 1.4.6 ([beaa46d](https://github.com/awaitstep/awaitstep/commit/beaa46de19d9214dd379832ea1fed2413ca2a506))
* use debounced value and handler in inline code editor ([cd972c8](https://github.com/awaitstep/awaitstep/commit/cd972c85ef1616114f105aba9fa1266973ee9d99))
* use region-specific endpoint for DirectMail API ([0138f46](https://github.com/awaitstep/awaitstep/commit/0138f4655eff1559ff6e2fcd01e92d5ea0fc3f09))
* use region-specific endpoint for DirectMail API ([82f8392](https://github.com/awaitstep/awaitstep/commit/82f8392bd994ecbf11bdcb96b7dbc7ab1d378843))


### Refactoring

* **direct-mail:** replace SDK with direct HTTP API calls ([76fbabb](https://github.com/awaitstep/awaitstep/commit/76fbabbf7cf13cbcb4efe1849936b361ff203e24))

## [1.4.5-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.4-beta.0...v1.4.5-beta.0) (2026-04-08)


### Bug Fixes

* add binding detection for AI, Vectorize, Analytics Engine, Hyperdrive, Browser, and Service ([e29ede1](https://github.com/awaitstep/awaitstep/commit/e29ede13d921db7c78faa11d587a5dc0af9a06a1))
* editor panel tabs, marketplace layout, and canvas polish ([28ba73b](https://github.com/awaitstep/awaitstep/commit/28ba73b394b66d0d2cf7e09d17ce13d7f0c21f09))
* switch parallel node codegen from Promise.all to Promise.allSettled ([c896916](https://github.com/awaitstep/awaitstep/commit/c8969166c98d8c0d3a3edd18dec53eb81dc4ccea))
* update canvas bindings panel with new binding type icons and detection ([348ba93](https://github.com/awaitstep/awaitstep/commit/348ba930055332468b886d97d59c584a4e297f63))


### Refactoring

* frontend design polish and self-explanatory UX ([f2dcbc5](https://github.com/awaitstep/awaitstep/commit/f2dcbc5d76b4a1a1ab41eb3d246fa6e4daa7a3a5))
* improve frontend design, readability, and self-explanatory UX ([d3e403d](https://github.com/awaitstep/awaitstep/commit/d3e403d6a7aa8eac8799a35d6ae5ee40086544d7))


### Documentation

* fix 17 factual inconsistencies across all documentation ([60e4493](https://github.com/awaitstep/awaitstep/commit/60e44933a4ae6881497259e049847fd926af9e00))
* fix 27 factual inconsistencies across all documentation ([93ff89d](https://github.com/awaitstep/awaitstep/commit/93ff89d201b1664fadabea29663b5343c767fc63))
* fix factual errors in setup, contributing, and getting started guides ([12d2fe3](https://github.com/awaitstep/awaitstep/commit/12d2fe3382d442b779621f456b1287d4cd387ab6))
* update documentation ([5e8d086](https://github.com/awaitstep/awaitstep/commit/5e8d0862fd29b862c235817cf321bdf75410c858))

## [1.4.4-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.3-beta.0...v1.4.4-beta.0) (2026-04-06)


### Bug Fixes

* Caddy proxy, port standardization, and env cleanup ([340065d](https://github.com/awaitstep/awaitstep/commit/340065d344a2fb57080298ace8c007c1108f0359))
* enforce write/deploy scopes on project CRUD and run lifecycle endpoints ([fb4d80e](https://github.com/awaitstep/awaitstep/commit/fb4d80e1892350e346c9c615feeca3f6bf59dff8))
* enforce write/deploy scopes on project CRUD and run lifecycle endpoints ([440fc99](https://github.com/awaitstep/awaitstep/commit/440fc99cd3bb0cfa0043c52c1321b1b8b0339203))
* proxy local dev server through Caddy reverse proxy ([26ce597](https://github.com/awaitstep/awaitstep/commit/26ce5974554541d5b2baf80ed58692b359318480))
* proxy local dev through Caddy and remove Resource Browser references ([b67ce97](https://github.com/awaitstep/awaitstep/commit/b67ce97fcfd17e08570b1f740b818655762364aa))
* **sign-in:** handle auth errors consistently across methods ([f8c665f](https://github.com/awaitstep/awaitstep/commit/f8c665f3d94d5d68824ae80512035f816a62d9fa))
* standardize API port to 8080 across dev and production ([2193ec4](https://github.com/awaitstep/awaitstep/commit/2193ec4b3d1abb274638e81ba74838f665467d4f))

## [1.4.3-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.2-beta.0...v1.4.3-beta.0) (2026-04-06)


### Bug Fixes

* expose local dev port in Docker and update docs ([113dd64](https://github.com/awaitstep/awaitstep/commit/113dd64b6a0e1446ec5b08b8fd2fb3349cc4a69c))
* local dev server accessible in Docker and docs updates ([0bd1f5b](https://github.com/awaitstep/awaitstep/commit/0bd1f5b1e160bf828d9bd3127fee3776c90f5ce6))
* make landing pages responsive on mobile ([11da2d1](https://github.com/awaitstep/awaitstep/commit/11da2d12a7c43133b2bc279c731852d269c6eccf))
* responsive landing pages and sub-workflow capitalization ([97bce25](https://github.com/awaitstep/awaitstep/commit/97bce25fbe4a81c262ef71d7485781db17e9d76c))
* use container IP for local dev URL in self-hosted environments ([a4dd2d5](https://github.com/awaitstep/awaitstep/commit/a4dd2d5dfe14a24cd64071e36b51f905c8777241))
* wait for wrangler IP lines before returning local dev URL ([0790b46](https://github.com/awaitstep/awaitstep/commit/0790b4647dbd1c4ee61d8a597f4de1bd4d4fd9e3))

## [1.4.2-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.1-beta.0...v1.4.2-beta.0) (2026-04-06)


### Bug Fixes

* preserve capitalization in sub-workflow binding name ([0be9c46](https://github.com/awaitstep/awaitstep/commit/0be9c46ec69ed93f1d0df8e0db83f45569c8d29b))
* register sub-workflow bindings in wrangler config with script_name ([d45479e](https://github.com/awaitstep/awaitstep/commit/d45479e1f6ceb4a8884bfa5c1731ef7cc6deccec))
* register sub-workflow wrangler bindings and add deploy toggles ([8e5b6d2](https://github.com/awaitstep/awaitstep/commit/8e5b6d2170b6ce68d4b5921374353f20e3af067c))
* sub-workflow wrangler bindings and deploy dialog toggles ([ba70b4c](https://github.com/awaitstep/awaitstep/commit/ba70b4c7d537062123837ab6f1240d315b2ebe7e))
* use class_name in sub-workflow wrangler bindings ([2c9a7dd](https://github.com/awaitstep/awaitstep/commit/2c9a7dd520c4c4e1c653352cfa02c7b5b72d36ca))
* **web:** correct fillOpacity JSX attribute in logo component ([8f15dc5](https://github.com/awaitstep/awaitstep/commit/8f15dc5afd7ba74c88e94cafd4086583720275d9))

## [1.4.1-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.4.0-beta.0...v1.4.1-beta.0) (2026-04-06)


### Bug Fixes

* change sub-workflow node input type from expression to json ([d15a55f](https://github.com/awaitstep/awaitstep/commit/d15a55f12d78531b558b31eab2b7fb4fcf4b84d8))
* pass workflow triggerCode to codegen and fix route pattern ([1bcf37f](https://github.com/awaitstep/awaitstep/commit/1bcf37fd010b409868059d0d9acf6ba233497d52))
* pass workflow triggerCode to codegen and fix route pattern ([fe161ac](https://github.com/awaitstep/awaitstep/commit/fe161ac68ecb5bfc540c1bbd9db0074ca93fed1b))
* patch transitive security vulnerabilities ([f102907](https://github.com/awaitstep/awaitstep/commit/f1029070c00514df1c7613e8df3c2098858d08ef))
* patch transitive security vulnerabilities via pnpm overrides ([8425f49](https://github.com/awaitstep/awaitstep/commit/8425f49f670eb1c55978b16e58444b61432ba94b))
* triggerCode codegen, security patches, and workflow fixes ([8b1084d](https://github.com/awaitstep/awaitstep/commit/8b1084dcaaa2a07ea182efa3a75918d2288523d9))
* **workflow-store:** add default description field to workflow state ([ac8675d](https://github.com/awaitstep/awaitstep/commit/ac8675d22df5393f052f3eeb3e050b62d193873a))

## [1.4.0-beta.0](https://github.com/awaitstep/awaitstep/compare/v1.3.0-beta.0...v1.4.0-beta.0) (2026-04-05)


### Features

* **account:** conditionally render connected accounts based on enabled OAuth providers ([174b581](https://github.com/awaitstep/awaitstep/commit/174b581fc34f8543e4e98a0b13ad5acfb3ccb05d))
* add 28 new registry nodes + audit fixes across all 44 nodes ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
* add base.json + overrides.json support for node versioning ([d33e6f8](https://github.com/awaitstep/awaitstep/commit/d33e6f85f503c9102e328a9499ee94ce95871b08))
* add documentation site ([46986a4](https://github.com/awaitstep/awaitstep/commit/46986a4fb61399946e5715d06c4a4ad8889aa53d))
* add logo and update email branding ([535a4e1](https://github.com/awaitstep/awaitstep/commit/535a4e164a7bafc94e86a6e9d0f6080790331403))
* add mailgun_send_email node to registry ([#59](https://github.com/awaitstep/awaitstep/issues/59)) ([16957ef](https://github.com/awaitstep/awaitstep/commit/16957efb6f006d5ae42f754bab8b204127f6632c))
* add request logger, fix session rate limiting, and 404 page ([13e35c3](https://github.com/awaitstep/awaitstep/commit/13e35c3701d36b2137d9b2975c936fc576d350ba))
* add VitePress documentation site ([8b4447c](https://github.com/awaitstep/awaitstep/commit/8b4447c7ebc979456783ec39456a6a64fefe846f))
* API key management UI and database migration ([0c14408](https://github.com/awaitstep/awaitstep/commit/0c144084ccdc97cc8c3f9399803d0e0d18b46b5c))
* API playground and endpoint documentation ([1a6ab24](https://github.com/awaitstep/awaitstep/commit/1a6ab24b49038a0b3e3edf4365362da601b30a6a))
* **api:** API security hardening and structured logging ([4a79cab](https://github.com/awaitstep/awaitstep/commit/4a79cab7417376205b850be2494fb60f2ca74662))
* **auth:** enable user deletion and conditional magic link plugin ([2edbd3e](https://github.com/awaitstep/awaitstep/commit/2edbd3e62abb2d021d47aa42560268bc7b1e736c))
* auto-detect bindings, remove resource pages, streamline deploy ([7862a4a](https://github.com/awaitstep/awaitstep/commit/7862a4a863c90b8d818b75c2c646b9e2d5cb1097))
* auto-detect resource bindings and remove CF resource pages ([ce34197](https://github.com/awaitstep/awaitstep/commit/ce34197a1d1d53a1f49ef312cd1908ef7bc0f89c))
* auto-detect resource bindings and wire into codegen/deploy ([c60a5fb](https://github.com/awaitstep/awaitstep/commit/c60a5fba71e135956d8a866314a3818af3ec5b1e))
* build-time node registry with API endpoints ([e59dfc3](https://github.com/awaitstep/awaitstep/commit/e59dfc3c61185f48d8c9e5065deec6e9beb999e1))
* custom node improvements (deps, codegen, defaults, icons) ([7b1eac3](https://github.com/awaitstep/awaitstep/commit/7b1eac3765827bcc81ed4285870c0e4900c9b7e6))
* custom node template compilation for codegen ([3893b7b](https://github.com/awaitstep/awaitstep/commit/3893b7ba02ef1e05dff31b27e12c0f38f84ae7d4))
* custom nodes IR foundation and dispatch hardening ([60d6798](https://github.com/awaitstep/awaitstep/commit/60d6798a9fa1087f01727d9f171ebe27863d3271))
* custom nodes Phase 2 — registry-driven palette and schema-driven config ([2d230dd](https://github.com/awaitstep/awaitstep/commit/2d230dddbe80f675c349aab300d1cda6c6cfd2de))
* debounce config panel input onChange handlers ([14716ed](https://github.com/awaitstep/awaitstep/commit/14716eda9805ac059ee7eace623e20ba84660b27))
* editable trigger code in workflow settings ([7320219](https://github.com/awaitstep/awaitstep/commit/7320219917c026d963fc82221a050f6cd48c81c5))
* environment variable management + missing node detection ([72b8c7d](https://github.com/awaitstep/awaitstep/commit/72b8c7db4c650a2a76a82fa834ca96ce38c64de8))
* frontend org/project context, switcher, and setup ([a0cb640](https://github.com/awaitstep/awaitstep/commit/a0cb640260a450aa6888471992cce9516a7dc3b2))
* landing page, custom routes, and workflow fixes ([e0ead5c](https://github.com/awaitstep/awaitstep/commit/e0ead5c13d5e4a8d837deff07411014b11e525bb))
* local workflow testing with wrangler dev ([41c6bb8](https://github.com/awaitstep/awaitstep/commit/41c6bb89dbc7031b6329dc5029413aa120f1528a))
* node-author agent, /create-node skill, and authoring guide ([dd4fa79](https://github.com/awaitstep/awaitstep/commit/dd4fa797827f222b0bb73f7dc55c11430ca6af71))
* node-cli with generate command and example node ([001b551](https://github.com/awaitstep/awaitstep/commit/001b551d01bcfc3a9a346087d21c5b8f84483d31))
* npm dependency support for workflows ([dc3f022](https://github.com/awaitstep/awaitstep/commit/dc3f022086f93a82f3d721335e297b0f16167d1e))
* organizations and projects ownership model ([abe191f](https://github.com/awaitstep/awaitstep/commit/abe191f51f10fb56e42b10edf90a6914904072e6))
* persist workflow env vars to DB and load on open ([922db4a](https://github.com/awaitstep/awaitstep/commit/922db4a7d92e008e2e1b468d4bf00aeee1d2866c))
* Phase 1 audit gap implementations ([a76f1c3](https://github.com/awaitstep/awaitstep/commit/a76f1c3bbd3a6185c7ea09204d72279967fc0209))
* preview mode for codegen hides node class implementations ([5a89a56](https://github.com/awaitstep/awaitstep/commit/5a89a5600bfa2221eb78e39972b2531f8ee3a0f3))
* preview mode for codegen hides node class implementations ([b770b76](https://github.com/awaitstep/awaitstep/commit/b770b762a1c3cd9a0b36a5aa22aec17347c8000e))
* preview mode for codegen hides node class implementations ([c220b81](https://github.com/awaitstep/awaitstep/commit/c220b8188aae191781b23a574872d77c72c70340))
* preview mode for codegen hides node class implementations ([c96274d](https://github.com/awaitstep/awaitstep/commit/c96274d2a5d63121970f698c0be6d9c015de6c20))
* preview mode for codegen hides node class implementations ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
* redesign homepage with handwritten hero and feature grid ([b86cd6d](https://github.com/awaitstep/awaitstep/commit/b86cd6d7dcd7023dd6ec58271f660298b90625fc))
* remote node registry with marketplace ([e2a39ea](https://github.com/awaitstep/awaitstep/commit/e2a39ea19a845551dbbc39d82ed095dd8c9483ad))
* scaffold landing page site (apps/www) ([cf27143](https://github.com/awaitstep/awaitstep/commit/cf271432712fffb4e5a400bf7f53bfa098db2b0e))
* scaffold landing page site (apps/www) ([724d0b9](https://github.com/awaitstep/awaitstep/commit/724d0b984d6b756e73013da0995de63d5985ac29))
* settings, security, onboarding, and code quality improvements ([e510d8f](https://github.com/awaitstep/awaitstep/commit/e510d8f4eaf9f174a8120c5d36573c3cf123bda3))
* smart install script with auto Caddy setup ([20c6979](https://github.com/awaitstep/awaitstep/commit/20c697963f28754ce02050539e21426ff9d6c34f))
* support SECRET_ prefix for encrypted workflow env vars ([3a9e6cc](https://github.com/awaitstep/awaitstep/commit/3a9e6ccc3903a1586a4c4144f83f4736a0344e8c))
* visual canvas and deployment v0.0.1 ([e5a2cd9](https://github.com/awaitstep/awaitstep/commit/e5a2cd9643d5f691cbfb0bf7dd0216944538b183))
* **web:** add favicon to web application ([7f6f662](https://github.com/awaitstep/awaitstep/commit/7f6f662a5c4004f6a6404b84ee7f8c23552e2089))
* **web:** add new logo and update branding colors ([087cb43](https://github.com/awaitstep/awaitstep/commit/087cb43a4cb5c50f79208f42467715f8f83fdbde))
* **web:** breadcrumb navigation and card list redesign ([b123d75](https://github.com/awaitstep/awaitstep/commit/b123d75cd00644b8526e13df4fd1a7e9216241a4))
* **web:** move trigger code editor to its own overlay dialog ([dc19196](https://github.com/awaitstep/awaitstep/commit/dc19196793d3deb4665f949708b4ce48d9397234))
* workflow secret envs + http body codegen fix ([00daec8](https://github.com/awaitstep/awaitstep/commit/00daec817663ec50c14823909b44bfac84d72e4c))
* workflow versioning suite ([390b12c](https://github.com/awaitstep/awaitstep/commit/390b12c2c5487d21f7bd2c0b8a973c70f6a84c0d))


### Bug Fixes

* add ca-certificates to Docker image for TLS support ([ea17e50](https://github.com/awaitstep/awaitstep/commit/ea17e5049ee65c16782049140b110d2861f64450))
* add curl to Docker image for healthcheck support ([56eacba](https://github.com/awaitstep/awaitstep/commit/56eacbae78db950b718838e473c8b609fb264469))
* add curl to Docker image for healthcheck support ([468bfed](https://github.com/awaitstep/awaitstep/commit/468bfed29039ae5aab1976ff879fe2819392118a))
* add packages:write permission to release workflow ([f03b45f](https://github.com/awaitstep/awaitstep/commit/f03b45fb98e0c9220926ed2ebf1be2514427e0c9))
* allow deleting workflow versions with existing runs/deployments ([36292b2](https://github.com/awaitstep/awaitstep/commit/36292b2b9f8049ad87001f719b2f70cb9b2b3767))
* API security hardening and dependency patches ([b47ab91](https://github.com/awaitstep/awaitstep/commit/b47ab9167ca8e5d227b72232390c21b2f5452955))
* **api:** change health check endpoint from /health to /api/health ([01aac6a](https://github.com/awaitstep/awaitstep/commit/01aac6ac64abc347acee11f84a124b8a0c830527))
* **api:** sanitize workflow name in CF API calls for run operations ([25b6180](https://github.com/awaitstep/awaitstep/commit/25b6180331c7b48d9dbbbdf15dd54c8ceb6f2b9a))
* baseURL init order and registry URL update ([3a71a62](https://github.com/awaitstep/awaitstep/commit/3a71a620c1a326f78c1cb6e344c078648b324a20))
* checksum mismatch in registry client ([#56](https://github.com/awaitstep/awaitstep/issues/56)) ([9466339](https://github.com/awaitstep/awaitstep/commit/94663392d0e3968b5db58e14357ae69e28e800a6))
* CI workflow formatting and bug fixes ([#58](https://github.com/awaitstep/awaitstep/issues/58)) ([9eae7c0](https://github.com/awaitstep/awaitstep/commit/9eae7c030fb241c0897f08ef64d534e7cab5ae66))
* **cloudflare:** bind wrangler dev to 0.0.0.0 and remove global install ([ee78e88](https://github.com/awaitstep/awaitstep/commit/ee78e886368952d242e9d1a399cf9a0058a23d5e))
* **codegen:** rewrite env. to this.env. inside workflow run() body ([c22b6a9](https://github.com/awaitstep/awaitstep/commit/c22b6a9c87482d6f4601e94d53ae6247a8494f91))
* commit registry index.json and upgrade CI to Node 22 ([0b56dc3](https://github.com/awaitstep/awaitstep/commit/0b56dc3ed3653837d2e370ae37e906f2340ecbd1))
* **connections:** handle JSON parsing errors in credential redaction ([77e96f7](https://github.com/awaitstep/awaitstep/commit/77e96f7a24f2b8e629aad18f042d09c190f4365e))
* **deploy:** use wrangler secret put for secrets instead of .env file ([9b041c3](https://github.com/awaitstep/awaitstep/commit/9b041c354c9d50a8137f7e96998b8b21c4c92def))
* **deploy:** write .env file for wrangler and separate secrets from vars ([0795c28](https://github.com/awaitstep/awaitstep/commit/0795c28a30537e4364c04c4cc08cf0f0ae10d3d4))
* dismissable org/project dialogs with centralized guards ([701831d](https://github.com/awaitstep/awaitstep/commit/701831d1b0041f0a67878497f11defd5231b4298))
* **email:** pass appUrl to magic link email template ([a5e483c](https://github.com/awaitstep/awaitstep/commit/a5e483c7fa0beb0ba3ca7db2b8b4df0fb7b30f37))
* emit http body as raw JS expression and fix template bodies ([4e809d0](https://github.com/awaitstep/awaitstep/commit/4e809d0a5c3db54316042d625a5fdfe8c471bb3d))
* enable local dev routes in all environments ([284ff2d](https://github.com/awaitstep/awaitstep/commit/284ff2d47af4ba680be7c9996b303b8bb98c032b))
* enable local dev routes in all environments ([9ea295a](https://github.com/awaitstep/awaitstep/commit/9ea295ad9b42eab9a83fd33e49a37c8e2f8dad83))
* exclude _BINDING_ID env vars from wrangler and local dev ([ce22452](https://github.com/awaitstep/awaitstep/commit/ce22452840870ed03241878d3cc6a2b7f56f7dce))
* generate node.json from base + overrides during registry build ([13a2f5f](https://github.com/awaitstep/awaitstep/commit/13a2f5f92317aaa62ea5e327a239bde093a1b34e))
* generate node.json from base + overrides, update registry CI ([ef80e2b](https://github.com/awaitstep/awaitstep/commit/ef80e2bdc418fcf40b5b88c480a352026fdd9da5))
* improve install.sh with interactive prompts for all config ([af165f4](https://github.com/awaitstep/awaitstep/commit/af165f439462f0571886e783408b2e9eecc09d26))
* install wrangler in Docker image for local dev support ([b420661](https://github.com/awaitstep/awaitstep/commit/b42066164d6870be77462dda90588c195d6133b9))
* install wrangler in Docker image for local dev support ([33514e4](https://github.com/awaitstep/awaitstep/commit/33514e459cb44907b66b0a68dba59f86bbc3c0c6))
* local dev cleanup, ENABLE_LOCAL_DEV gate, clipboard fallback ([0aa50bd](https://github.com/awaitstep/awaitstep/commit/0aa50bdc738b50bbe1be054bccc7579d40ff17bc))
* **marketplace:** conditionally render dialog to fix query execution ([0a48cf0](https://github.com/awaitstep/awaitstep/commit/0a48cf02f05df42c1d9a7e49445e118ac9956034))
* move baseURL declaration before email service init ([67431e4](https://github.com/awaitstep/awaitstep/commit/67431e4d74933acbf10512a6d0ecaee68cebf641))
* navigate to workflows list after delete and codegen improvements ([7108f8b](https://github.com/awaitstep/awaitstep/commit/7108f8bd0ff4512db7234273bd9ba4a1839c1ad8))
* **org-dialog:** set active organization after creation for new users ([f0f7f7d](https://github.com/awaitstep/awaitstep/commit/f0f7f7d6296b339fceb845c77146e281560c9d19))
* **provider-cloudflare:** exclude binding IDs from environment variables ([188fefb](https://github.com/awaitstep/awaitstep/commit/188fefb27195b308b588afcf9323fd4b583883ef))
* qualify outer table column in correlated subqueries ([16e6757](https://github.com/awaitstep/awaitstep/commit/16e67575ee1b5e9862542e066281155dc8fab617))
* release-please beta track and meta description ([7ff75c8](https://github.com/awaitstep/awaitstep/commit/7ff75c830abdbd196345dabdce01552f30b6aeb9))
* resolve binding IDs from env vars, add nullable connection_id migration ([1b494c4](https://github.com/awaitstep/awaitstep/commit/1b494c4d14b035b8bfbc12fab57594b13e77e6ed))
* resolve Dependabot security alerts for picomatch, srvx, undici ([0db5335](https://github.com/awaitstep/awaitstep/commit/0db53356d36d26c448360fac20658a372b5ebef6))
* resolve merge conflicts from main, restore dev versions ([195198c](https://github.com/awaitstep/awaitstep/commit/195198c53b32767d55e3bf1c58ce37968e8998cf))
* security cleanup and persist trigger code to DB ([c55d1e5](https://github.com/awaitstep/awaitstep/commit/c55d1e5f7164c73115d02e86665b28aeea5b9e29))
* set release-please manifest to beta track and add meta description ([dbb9482](https://github.com/awaitstep/awaitstep/commit/dbb948265fb946b8878b9962853933e051d4ff52))
* **sign-in:** replace error state with toast notifications ([6ff1eae](https://github.com/awaitstep/awaitstep/commit/6ff1eae1d9d8d1275461d054e398a2c5ee7a3b9e))
* **sign-in:** replace error state with toast notifications ([ee8ff7e](https://github.com/awaitstep/awaitstep/commit/ee8ff7ec080fdc03333b9bc883f4ff42bb30cb24))
* silence zustand persist SSR warnings with createJSONStorage ([2edafad](https://github.com/awaitstep/awaitstep/commit/2edafada6eb2cc5deeb16963d8b48d25730825d8))
* split API and web into separate servers, decouple SSL from URL ([1c1e72f](https://github.com/awaitstep/awaitstep/commit/1c1e72f4f7a84efa0b2f8a28a660b12177740fbb))
* SSR server config falls back to PORT env for Docker ([cc81318](https://github.com/awaitstep/awaitstep/commit/cc813183f2ab0c0aed0e9d24e7efad80cc1c98a3))
* stop React Flow from intercepting keyboard events in side panels ([4525fad](https://github.com/awaitstep/awaitstep/commit/4525fadb4b853a221f84ec0c251945b6bfb786d9))
* switch Docker base to node:22-slim for workerd compatibility ([24403ea](https://github.com/awaitstep/awaitstep/commit/24403eaccee9a77e8a955e3d20db06c2d642d1b7))
* uninstall UI bug, brand icons, remove local resend node ([#57](https://github.com/awaitstep/awaitstep/issues/57)) ([0788fc3](https://github.com/awaitstep/awaitstep/commit/0788fc3e3f45f7473ac4addcddc5442355e6cb55))
* use loader instead of beforeLoad for local dev flag ([ba6f5d4](https://github.com/awaitstep/awaitstep/commit/ba6f5d4136b8d3c79dcb25ff44bb667bb1e8edd2))
* use relative URLs for auth client in Docker builds ([32798df](https://github.com/awaitstep/awaitstep/commit/32798df21a6588aa14b9588dd09aad95ce4702a1))
* use valid category values in node definitions ([#62](https://github.com/awaitstep/awaitstep/issues/62)) ([415972a](https://github.com/awaitstep/awaitstep/commit/415972aec8225fa3943d047d22b9a52db872d458))
* **web:** add back navigation arrow to workflow detail layout ([0d3c9db](https://github.com/awaitstep/awaitstep/commit/0d3c9db60d81428172b8a8712f596dea181102cd))
* **web:** add label editing for branch conditions ([24e5be2](https://github.com/awaitstep/awaitstep/commit/24e5be2526258d0e88148e0eeb432834ef1b4488))
* **web:** defer CodeEditor mount in settings to prevent flash ([79d6f6f](https://github.com/awaitstep/awaitstep/commit/79d6f6f80ed3a4a2d61acbba0a2b53341820e4d5))
* **web:** eagerly import WorkflowSettings to eliminate toggle flash ([19319ae](https://github.com/awaitstep/awaitstep/commit/19319ae671df5fa3d67c3d930c89afc647aed7d9))
* **web:** isolate trigger code editor into lazy-loaded component ([e2ffb5b](https://github.com/awaitstep/awaitstep/commit/e2ffb5bf8cc37b5e26891dcf55c8c9937813faeb))
* **web:** lazy-load code editor in workflow settings to prevent flash ([4a0aef3](https://github.com/awaitstep/awaitstep/commit/4a0aef32384388836ead36497daf3f102e6ba1b1))
* **web:** lazy-load WorkflowSettings to prevent flash on toggle ([cd53ce2](https://github.com/awaitstep/awaitstep/commit/cd53ce2db3ac7598757b0ba24544eefe3c2855f8))
* **web:** make Workflows breadcrumb clickable and show workflow ID ([5690075](https://github.com/awaitstep/awaitstep/commit/569007578ac6b473d554e0cdba05be41c20c2d12))
* **web:** move back link to content area matching run detail style ([bf4af03](https://github.com/awaitstep/awaitstep/commit/bf4af03a5a0e2d7ec47f5b1e1eef5d18fc05ae2d))
* **web:** point Workflows breadcrumb to /workflows ([6fa7b5c](https://github.com/awaitstep/awaitstep/commit/6fa7b5c0ce22a09764794137d6bc883f7ef87dc8))
* **web:** replace CodeEditor with textarea for trigger code ([fb3d9b9](https://github.com/awaitstep/awaitstep/commit/fb3d9b95e759c0f844ccfe6620641f3fb7984cb0))
* **web:** reset only non-canvas state when switching workflows ([7d3fbdc](https://github.com/awaitstep/awaitstep/commit/7d3fbdcfce72a06171073ea4545eaf48af6320ca))
* **web:** reset workflow state when switching between workflows ([8facc0d](https://github.com/awaitstep/awaitstep/commit/8facc0dee31c6e136ddff057e3b8e17551299d99))
* **web:** use breadcrumb nav for workflow detail pages ([8e33397](https://github.com/awaitstep/awaitstep/commit/8e3339773ea8cca694370147aea3662827552c75))
* **web:** use breadcrumb nav on run detail page ([34a4c57](https://github.com/awaitstep/awaitstep/commit/34a4c57f54019437c8be3e9610d7e724718c3d64))
* **web:** use CSS truncate for workflow ID breadcrumb ([5e7ccb5](https://github.com/awaitstep/awaitstep/commit/5e7ccb5e10031d2e2d681636ab56e8bbac2ee25f))
* **web:** use eager CodeEditor import in workflow settings ([b23b307](https://github.com/awaitstep/awaitstep/commit/b23b3074f313db531ca09f10c4b642ab11df7ca4))
* **web:** use router.history.back() and place back link above tabs ([4ce2faa](https://github.com/awaitstep/awaitstep/commit/4ce2faa7fe760f81f262794e31aeb2e976a0cc6a))
* workflow secret envs + http body codegen fix ([c05734d](https://github.com/awaitstep/awaitstep/commit/c05734d21f67f54673585d9d5a7b44c0eb9c8d95))


### Refactoring

* add floating bindings panel, remove manual binding UI and input params ([a88c243](https://github.com/awaitstep/awaitstep/commit/a88c2439d0a374e50fb0d29cd939c1ec78ae908f))
* class-based codegen for custom nodes + docs ([#70](https://github.com/awaitstep/awaitstep/issues/70)) ([1983c11](https://github.com/awaitstep/awaitstep/commit/1983c1102ca8b5c9cceb49db85ef2ef30e3d121e))
* data flow architecture, dashboard split, and cleanup ([ece826e](https://github.com/awaitstep/awaitstep/commit/ece826ed01521822bf7097e8d99155513ff8c4f9))
* decompose page components into sub-components ([bc2e3ad](https://github.com/awaitstep/awaitstep/commit/bc2e3ad2bd309489c448e228d926418c3c5767bb))
* drop generatedCode from workflow_versions ([e809ea3](https://github.com/awaitstep/awaitstep/commit/e809ea301f4cb8696d1b2d86e616044174228b6c))
* extract canvas route logic into hooks and utils ([f8349d3](https://github.com/awaitstep/awaitstep/commit/f8349d34c7e6c4bbb4ee46cd05a226daf5ad97b4))
* extract deploy dialog into hook, util, and sub-views ([97eb14f](https://github.com/awaitstep/awaitstep/commit/97eb14fb6631014f4cdce741ce1152569c51424e))
* extract static wrangler base config from dynamic generation ([0db0ed0](https://github.com/awaitstep/awaitstep/commit/0db0ed0aa5c2daaf90f328e754e9b59214ab5c2d))
* extract workflow hydration and derivation functions ([09ae4e3](https://github.com/awaitstep/awaitstep/commit/09ae4e3fcbf4fe95d88a0f47764f1e5b89bbcb25))
* extract workflow save/deploy logic into hook ([de3541c](https://github.com/awaitstep/awaitstep/commit/de3541c49868b087dabf37436e1b34af2ed34c0b))
* make worker package name configurable via APP_NAME env var ([0a01583](https://github.com/awaitstep/awaitstep/commit/0a01583fd542c9514d38154ecdf3d31d8f548319))
* migrate useBlocker to non-deprecated API ([061f158](https://github.com/awaitstep/awaitstep/commit/061f1583429606a39ec20f52969aac53364fd2bf))
* remove self-hosted Cloudflare connection flow ([8d7a45d](https://github.com/awaitstep/awaitstep/commit/8d7a45d779c51efa725a3ee30e80d47549c36f74))
* **router:** restructure routes by moving env-vars out of resources ([96161b6](https://github.com/awaitstep/awaitstep/commit/96161b638d47e9f34124984fa008798c05d2e973))
* service-level nodes, tests, and production fixes ([#61](https://github.com/awaitstep/awaitstep/issues/61)) ([d5ff7fa](https://github.com/awaitstep/awaitstep/commit/d5ff7faee005ee62684fe3d27eb4aa9316d0f619))
* slim down canvas route to thin orchestrator ([2902ee2](https://github.com/awaitstep/awaitstep/commit/2902ee280a43815aa8c9da10922189dbcffdba4f))
* split canvas route into sub-components ([4c1692f](https://github.com/awaitstep/awaitstep/commit/4c1692f907bf8ca8eeca88605e7b9844a28bfb10))
* standardize Zustand store access patterns ([8256836](https://github.com/awaitstep/awaitstep/commit/8256836a0a9d0f894280deacad45ec70ddb3e093))
* stateless local dev with shared workflow preparation ([fa90e73](https://github.com/awaitstep/awaitstep/commit/fa90e73f5970fcc490353fd25c8b3c0095e24fb0))
* **ui:** adjust error display and placeholder contrast ([b8e5022](https://github.com/awaitstep/awaitstep/commit/b8e5022d7be0dd9722cfd8f44a1ea88bc590c534))
* unified node model — all nodes follow NodeDefinition spec ([c015dd2](https://github.com/awaitstep/awaitstep/commit/c015dd299f578b15274bb0b04c22794c58440fa0))
* use npx wrangler instead of resolving wrangler binary ([2405511](https://github.com/awaitstep/awaitstep/commit/2405511f5aaa9ee3feedeea84164cd8cc5e6ad5a))
* **web:** move Entry button from toolbar to code preview header ([60b5be4](https://github.com/awaitstep/awaitstep/commit/60b5be47c6ecad310bb78e3d5b68b14875e416ec))
* **web:** simplify local dev hook and remove unused UI elements ([98d2a34](https://github.com/awaitstep/awaitstep/commit/98d2a34d060d2ad3dc4ae3f60daa7716bc1e236e))


### Performance

* replace vite-tsconfig-paths plugin with native resolve.tsconfigPaths ([7037ead](https://github.com/awaitstep/awaitstep/commit/7037ead66efdb62e420234536ef71b7c15e434cc))
* replace vite-tsconfig-paths with native Vite 8 resolution ([940032a](https://github.com/awaitstep/awaitstep/commit/940032a74872cfed113abb0b08122224c3c2de64))


### Documentation

* add AI usage policy ([ee9adb0](https://github.com/awaitstep/awaitstep/commit/ee9adb095c67a82df560c4769eb9647a1bc04244))
* add Claude Code project rules ([99ee603](https://github.com/awaitstep/awaitstep/commit/99ee603c0a12eaa89e7dcf4d0f82659e0dd97729))
* add phase 1 implementation plan ([2603c97](https://github.com/awaitstep/awaitstep/commit/2603c97bedf4456fce251855cf96f87ae0643b39))
* add security policy ([6abb65e](https://github.com/awaitstep/awaitstep/commit/6abb65ea266c862c7096a5706e061d52ea09ac15))
* add security policy and AI usage policy ([cad6907](https://github.com/awaitstep/awaitstep/commit/cad69076ca9635685377ef2204ece642a0836008))
* add security policy, AI usage policy, and PR AI disclosure ([fd7cc68](https://github.com/awaitstep/awaitstep/commit/fd7cc68d8c50a55d5ea39e985e8cdfdce90a2507))
* link policies from README, CONTRIBUTING, and PR template ([ef967c9](https://github.com/awaitstep/awaitstep/commit/ef967c974e1ad7b4939c0e428d4f7d655a883f6d))
* rewrite README as feature-focused landing page ([6d85242](https://github.com/awaitstep/awaitstep/commit/6d85242aae9bab633952e14b60669097255f56cf))
* rewrite README as feature-focused landing page ([49923ee](https://github.com/awaitstep/awaitstep/commit/49923ee7b77898df947e6c4a5cc6e08fe27c92c1))
* update architecture, add custom nodes and compilation docs ([f92afc3](https://github.com/awaitstep/awaitstep/commit/f92afc3a7eb3fa213ce1418f771108704402502a))
* update architecture, READMEs, and changelog for recent features ([b4cc151](https://github.com/awaitstep/awaitstep/commit/b4cc151015b5faae4888825367b44cd1bfa539d4))
* update repository URLs from awaitstep.dev to awaitstep ([84080a4](https://github.com/awaitstep/awaitstep/commit/84080a48ca824d5a74a8fe2cfb44deaa7d315be5))

## [1.3.0](https://github.com/awaitstep/awaitstep/compare/v1.2.0...v1.3.0) (2026-04-04)


### Features

* add documentation site ([46986a4](https://github.com/awaitstep/awaitstep/commit/46986a4fb61399946e5715d06c4a4ad8889aa53d))
* add VitePress documentation site ([8b4447c](https://github.com/awaitstep/awaitstep/commit/8b4447c7ebc979456783ec39456a6a64fefe846f))
* support SECRET_ prefix for encrypted workflow env vars ([3a9e6cc](https://github.com/awaitstep/awaitstep/commit/3a9e6ccc3903a1586a4c4144f83f4736a0344e8c))
* workflow secret envs + http body codegen fix ([00daec8](https://github.com/awaitstep/awaitstep/commit/00daec817663ec50c14823909b44bfac84d72e4c))


### Bug Fixes

* **api:** change health check endpoint from /health to /api/health ([01aac6a](https://github.com/awaitstep/awaitstep/commit/01aac6ac64abc347acee11f84a124b8a0c830527))
* docs accuracy audit — remove fake shortcuts, fix IR example, clean unused images ([e09246c](https://github.com/awaitstep/awaitstep/commit/e09246cdf001e0f4ef87982cf7da8cb07e530e19))
* emit http body as raw JS expression and fix template bodies ([4e809d0](https://github.com/awaitstep/awaitstep/commit/4e809d0a5c3db54316042d625a5fdfe8c471bb3d))
* workflow secret envs + http body codegen fix ([c05734d](https://github.com/awaitstep/awaitstep/commit/c05734d21f67f54673585d9d5a7b44c0eb9c8d95))


### Documentation

* update repository URLs from awaitstep.dev to awaitstep ([84080a4](https://github.com/awaitstep/awaitstep/commit/84080a48ca824d5a74a8fe2cfb44deaa7d315be5))

## [1.2.0](https://github.com/awaitstep/awaitstep/compare/v1.1.2...v1.2.0) (2026-04-03)


### Features

* add base.json + overrides.json support for node versioning ([d33e6f8](https://github.com/awaitstep/awaitstep/commit/d33e6f85f503c9102e328a9499ee94ce95871b08))
* auto-detect bindings, remove resource pages, streamline deploy ([7862a4a](https://github.com/awaitstep/awaitstep/commit/7862a4a863c90b8d818b75c2c646b9e2d5cb1097))
* auto-detect resource bindings and remove CF resource pages ([ce34197](https://github.com/awaitstep/awaitstep/commit/ce34197a1d1d53a1f49ef312cd1908ef7bc0f89c))
* auto-detect resource bindings and wire into codegen/deploy ([c60a5fb](https://github.com/awaitstep/awaitstep/commit/c60a5fba71e135956d8a866314a3818af3ec5b1e))


### Bug Fixes

* add ca-certificates to Docker image for TLS support ([ea17e50](https://github.com/awaitstep/awaitstep/commit/ea17e5049ee65c16782049140b110d2861f64450))
* generate node.json from base + overrides during registry build ([13a2f5f](https://github.com/awaitstep/awaitstep/commit/13a2f5f92317aaa62ea5e327a239bde093a1b34e))
* generate node.json from base + overrides, update registry CI ([ef80e2b](https://github.com/awaitstep/awaitstep/commit/ef80e2bdc418fcf40b5b88c480a352026fdd9da5))
* **marketplace:** conditionally render dialog to fix query execution ([0a48cf0](https://github.com/awaitstep/awaitstep/commit/0a48cf02f05df42c1d9a7e49445e118ac9956034))
* resolve binding IDs from env vars, add nullable connection_id migration ([1b494c4](https://github.com/awaitstep/awaitstep/commit/1b494c4d14b035b8bfbc12fab57594b13e77e6ed))


### Refactoring

* add floating bindings panel, remove manual binding UI and input params ([a88c243](https://github.com/awaitstep/awaitstep/commit/a88c2439d0a374e50fb0d29cd939c1ec78ae908f))
* **router:** restructure routes by moving env-vars out of resources ([96161b6](https://github.com/awaitstep/awaitstep/commit/96161b638d47e9f34124984fa008798c05d2e973))
* **ui:** adjust error display and placeholder contrast ([b8e5022](https://github.com/awaitstep/awaitstep/commit/b8e5022d7be0dd9722cfd8f44a1ea88bc590c534))

## [1.1.2](https://github.com/awaitstep/awaitstep/compare/v1.1.1...v1.1.2) (2026-04-03)


### Bug Fixes

* baseURL init order and registry URL update ([3a71a62](https://github.com/awaitstep/awaitstep/commit/3a71a620c1a326f78c1cb6e344c078648b324a20))
* move baseURL declaration before email service init ([67431e4](https://github.com/awaitstep/awaitstep/commit/67431e4d74933acbf10512a6d0ecaee68cebf641))

## [1.1.1](https://github.com/awaitstep/awaitstep/compare/v1.1.0...v1.1.1) (2026-04-03)


### Bug Fixes

* **connections:** handle JSON parsing errors in credential redaction ([77e96f7](https://github.com/awaitstep/awaitstep/commit/77e96f7a24f2b8e629aad18f042d09c190f4365e))
* **email:** pass appUrl to magic link email template ([a5e483c](https://github.com/awaitstep/awaitstep/commit/a5e483c7fa0beb0ba3ca7db2b8b4df0fb7b30f37))
* **sign-in:** replace error state with toast notifications ([6ff1eae](https://github.com/awaitstep/awaitstep/commit/6ff1eae1d9d8d1275461d054e398a2c5ee7a3b9e))
* **sign-in:** replace error state with toast notifications ([ee8ff7e](https://github.com/awaitstep/awaitstep/commit/ee8ff7ec080fdc03333b9bc883f4ff42bb30cb24))
* split API and web into separate servers, decouple SSL from URL ([1c1e72f](https://github.com/awaitstep/awaitstep/commit/1c1e72f4f7a84efa0b2f8a28a660b12177740fbb))

## [1.1.0](https://github.com/awaitstep/awaitstep/compare/v1.0.0...v1.1.0) (2026-04-03)

### Features

- **web:** add favicon to web application ([7f6f662](https://github.com/awaitstep/awaitstep/commit/7f6f662a5c4004f6a6404b84ee7f8c23552e2089))

### Documentation

- add AI usage policy ([ee9adb0](https://github.com/awaitstep/awaitstep/commit/ee9adb095c67a82df560c4769eb9647a1bc04244))
- add security policy ([6abb65e](https://github.com/awaitstep/awaitstep/commit/6abb65ea266c862c7096a5706e061d52ea09ac15))
- add security policy and AI usage policy ([cad6907](https://github.com/awaitstep/awaitstep/commit/cad69076ca9635685377ef2204ece642a0836008))
- add security policy, AI usage policy, and PR AI disclosure ([fd7cc68](https://github.com/awaitstep/awaitstep/commit/fd7cc68d8c50a55d5ea39e985e8cdfdce90a2507))
- link policies from README, CONTRIBUTING, and PR template ([ef967c9](https://github.com/awaitstep/awaitstep/commit/ef967c974e1ad7b4939c0e428d4f7d655a883f6d))
- rewrite README as feature-focused landing page ([6d85242](https://github.com/awaitstep/awaitstep/commit/6d85242aae9bab633952e14b60669097255f56cf))
- rewrite README as feature-focused landing page ([49923ee](https://github.com/awaitstep/awaitstep/commit/49923ee7b77898df947e6c4a5cc6e08fe27c92c1))

## 1.0.0 (2026-04-03)

### Features

- **account:** conditionally render connected accounts based on enabled OAuth providers ([174b581](https://github.com/awaitstep/awaitstep/commit/174b581fc34f8543e4e98a0b13ad5acfb3ccb05d))
- add 28 new registry nodes + audit fixes across all 44 nodes ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
- add logo and update email branding ([535a4e1](https://github.com/awaitstep/awaitstep/commit/535a4e164a7bafc94e86a6e9d0f6080790331403))
- add mailgun_send_email node to registry ([#59](https://github.com/awaitstep/awaitstep/issues/59)) ([16957ef](https://github.com/awaitstep/awaitstep/commit/16957efb6f006d5ae42f754bab8b204127f6632c))
- add request logger, fix session rate limiting, and 404 page ([13e35c3](https://github.com/awaitstep/awaitstep/commit/13e35c3701d36b2137d9b2975c936fc576d350ba))
- API key management UI and database migration ([0c14408](https://github.com/awaitstep/awaitstep/commit/0c144084ccdc97cc8c3f9399803d0e0d18b46b5c))
- API playground and endpoint documentation ([1a6ab24](https://github.com/awaitstep/awaitstep/commit/1a6ab24b49038a0b3e3edf4365362da601b30a6a))
- **api:** API security hardening and structured logging ([4a79cab](https://github.com/awaitstep/awaitstep/commit/4a79cab7417376205b850be2494fb60f2ca74662))
- **auth:** enable user deletion and conditional magic link plugin ([2edbd3e](https://github.com/awaitstep/awaitstep/commit/2edbd3e62abb2d021d47aa42560268bc7b1e736c))
- build-time node registry with API endpoints ([e59dfc3](https://github.com/awaitstep/awaitstep/commit/e59dfc3c61185f48d8c9e5065deec6e9beb999e1))
- custom node improvements (deps, codegen, defaults, icons) ([7b1eac3](https://github.com/awaitstep/awaitstep/commit/7b1eac3765827bcc81ed4285870c0e4900c9b7e6))
- custom node template compilation for codegen ([3893b7b](https://github.com/awaitstep/awaitstep/commit/3893b7ba02ef1e05dff31b27e12c0f38f84ae7d4))
- custom nodes IR foundation and dispatch hardening ([60d6798](https://github.com/awaitstep/awaitstep/commit/60d6798a9fa1087f01727d9f171ebe27863d3271))
- custom nodes Phase 2 — registry-driven palette and schema-driven config ([2d230dd](https://github.com/awaitstep/awaitstep/commit/2d230dddbe80f675c349aab300d1cda6c6cfd2de))
- debounce config panel input onChange handlers ([14716ed](https://github.com/awaitstep/awaitstep/commit/14716eda9805ac059ee7eace623e20ba84660b27))
- editable trigger code in workflow settings ([7320219](https://github.com/awaitstep/awaitstep/commit/7320219917c026d963fc82221a050f6cd48c81c5))
- environment variable management + missing node detection ([72b8c7d](https://github.com/awaitstep/awaitstep/commit/72b8c7db4c650a2a76a82fa834ca96ce38c64de8))
- frontend org/project context, switcher, and setup ([a0cb640](https://github.com/awaitstep/awaitstep/commit/a0cb640260a450aa6888471992cce9516a7dc3b2))
- local workflow testing with wrangler dev ([41c6bb8](https://github.com/awaitstep/awaitstep/commit/41c6bb89dbc7031b6329dc5029413aa120f1528a))
- node-author agent, /create-node skill, and authoring guide ([dd4fa79](https://github.com/awaitstep/awaitstep/commit/dd4fa797827f222b0bb73f7dc55c11430ca6af71))
- node-cli with generate command and example node ([001b551](https://github.com/awaitstep/awaitstep/commit/001b551d01bcfc3a9a346087d21c5b8f84483d31))
- npm dependency support for workflows ([dc3f022](https://github.com/awaitstep/awaitstep/commit/dc3f022086f93a82f3d721335e297b0f16167d1e))
- organizations and projects ownership model ([abe191f](https://github.com/awaitstep/awaitstep/commit/abe191f51f10fb56e42b10edf90a6914904072e6))
- persist workflow env vars to DB and load on open ([922db4a](https://github.com/awaitstep/awaitstep/commit/922db4a7d92e008e2e1b468d4bf00aeee1d2866c))
- Phase 1 audit gap implementations ([a76f1c3](https://github.com/awaitstep/awaitstep/commit/a76f1c3bbd3a6185c7ea09204d72279967fc0209))
- preview mode for codegen hides node class implementations ([5a89a56](https://github.com/awaitstep/awaitstep/commit/5a89a5600bfa2221eb78e39972b2531f8ee3a0f3))
- preview mode for codegen hides node class implementations ([b770b76](https://github.com/awaitstep/awaitstep/commit/b770b762a1c3cd9a0b36a5aa22aec17347c8000e))
- preview mode for codegen hides node class implementations ([c220b81](https://github.com/awaitstep/awaitstep/commit/c220b8188aae191781b23a574872d77c72c70340))
- preview mode for codegen hides node class implementations ([c96274d](https://github.com/awaitstep/awaitstep/commit/c96274d2a5d63121970f698c0be6d9c015de6c20))
- preview mode for codegen hides node class implementations ([369b09c](https://github.com/awaitstep/awaitstep/commit/369b09cd293184b620a584ad68084a75f4248e1f))
- redesign homepage with handwritten hero and feature grid ([b86cd6d](https://github.com/awaitstep/awaitstep/commit/b86cd6d7dcd7023dd6ec58271f660298b90625fc))
- remote node registry with marketplace ([e2a39ea](https://github.com/awaitstep/awaitstep/commit/e2a39ea19a845551dbbc39d82ed095dd8c9483ad))
- settings, security, onboarding, and code quality improvements ([e510d8f](https://github.com/awaitstep/awaitstep/commit/e510d8f4eaf9f174a8120c5d36573c3cf123bda3))
- smart install script with auto Caddy setup ([20c6979](https://github.com/awaitstep/awaitstep/commit/20c697963f28754ce02050539e21426ff9d6c34f))
- visual canvas and deployment v0.0.1 ([e5a2cd9](https://github.com/awaitstep/awaitstep/commit/e5a2cd9643d5f691cbfb0bf7dd0216944538b183))
- **web:** add new logo and update branding colors ([087cb43](https://github.com/awaitstep/awaitstep/commit/087cb43a4cb5c50f79208f42467715f8f83fdbde))
- **web:** breadcrumb navigation and card list redesign ([b123d75](https://github.com/awaitstep/awaitstep/commit/b123d75cd00644b8526e13df4fd1a7e9216241a4))
- **web:** move trigger code editor to its own overlay dialog ([dc19196](https://github.com/awaitstep/awaitstep/commit/dc19196793d3deb4665f949708b4ce48d9397234))
- workflow versioning suite ([390b12c](https://github.com/awaitstep/awaitstep/commit/390b12c2c5487d21f7bd2c0b8a973c70f6a84c0d))

### Bug Fixes

- add curl to Docker image for healthcheck support ([56eacba](https://github.com/awaitstep/awaitstep/commit/56eacbae78db950b718838e473c8b609fb264469))
- add curl to Docker image for healthcheck support ([468bfed](https://github.com/awaitstep/awaitstep/commit/468bfed29039ae5aab1976ff879fe2819392118a))
- add packages:write permission to release workflow ([f03b45f](https://github.com/awaitstep/awaitstep/commit/f03b45fb98e0c9220926ed2ebf1be2514427e0c9))
- API security hardening and dependency patches ([b47ab91](https://github.com/awaitstep/awaitstep/commit/b47ab9167ca8e5d227b72232390c21b2f5452955))
- **api:** sanitize workflow name in CF API calls for run operations ([25b6180](https://github.com/awaitstep/awaitstep/commit/25b6180331c7b48d9dbbbdf15dd54c8ceb6f2b9a))
- checksum mismatch in registry client ([#56](https://github.com/awaitstep/awaitstep/issues/56)) ([9466339](https://github.com/awaitstep/awaitstep/commit/94663392d0e3968b5db58e14357ae69e28e800a6))
- CI workflow formatting and bug fixes ([#58](https://github.com/awaitstep/awaitstep/issues/58)) ([9eae7c0](https://github.com/awaitstep/awaitstep/commit/9eae7c030fb241c0897f08ef64d534e7cab5ae66))
- **cloudflare:** bind wrangler dev to 0.0.0.0 and remove global install ([ee78e88](https://github.com/awaitstep/awaitstep/commit/ee78e886368952d242e9d1a399cf9a0058a23d5e))
- **codegen:** rewrite env. to this.env. inside workflow run() body ([c22b6a9](https://github.com/awaitstep/awaitstep/commit/c22b6a9c87482d6f4601e94d53ae6247a8494f91))
- commit registry index.json and upgrade CI to Node 22 ([0b56dc3](https://github.com/awaitstep/awaitstep/commit/0b56dc3ed3653837d2e370ae37e906f2340ecbd1))
- **deploy:** use wrangler secret put for secrets instead of .env file ([9b041c3](https://github.com/awaitstep/awaitstep/commit/9b041c354c9d50a8137f7e96998b8b21c4c92def))
- **deploy:** write .env file for wrangler and separate secrets from vars ([0795c28](https://github.com/awaitstep/awaitstep/commit/0795c28a30537e4364c04c4cc08cf0f0ae10d3d4))
- dismissable org/project dialogs with centralized guards ([701831d](https://github.com/awaitstep/awaitstep/commit/701831d1b0041f0a67878497f11defd5231b4298))
- enable local dev routes in all environments ([284ff2d](https://github.com/awaitstep/awaitstep/commit/284ff2d47af4ba680be7c9996b303b8bb98c032b))
- enable local dev routes in all environments ([9ea295a](https://github.com/awaitstep/awaitstep/commit/9ea295ad9b42eab9a83fd33e49a37c8e2f8dad83))
- improve install.sh with interactive prompts for all config ([af165f4](https://github.com/awaitstep/awaitstep/commit/af165f439462f0571886e783408b2e9eecc09d26))
- install wrangler in Docker image for local dev support ([b420661](https://github.com/awaitstep/awaitstep/commit/b42066164d6870be77462dda90588c195d6133b9))
- install wrangler in Docker image for local dev support ([33514e4](https://github.com/awaitstep/awaitstep/commit/33514e459cb44907b66b0a68dba59f86bbc3c0c6))
- local dev cleanup, ENABLE_LOCAL_DEV gate, clipboard fallback ([0aa50bd](https://github.com/awaitstep/awaitstep/commit/0aa50bdc738b50bbe1be054bccc7579d40ff17bc))
- **org-dialog:** set active organization after creation for new users ([f0f7f7d](https://github.com/awaitstep/awaitstep/commit/f0f7f7d6296b339fceb845c77146e281560c9d19))
- qualify outer table column in correlated subqueries ([16e6757](https://github.com/awaitstep/awaitstep/commit/16e67575ee1b5e9862542e066281155dc8fab617))
- resolve Dependabot security alerts for picomatch, srvx, undici ([0db5335](https://github.com/awaitstep/awaitstep/commit/0db53356d36d26c448360fac20658a372b5ebef6))
- resolve merge conflicts from main, restore dev versions ([195198c](https://github.com/awaitstep/awaitstep/commit/195198c53b32767d55e3bf1c58ce37968e8998cf))
- security cleanup and persist trigger code to DB ([c55d1e5](https://github.com/awaitstep/awaitstep/commit/c55d1e5f7164c73115d02e86665b28aeea5b9e29))
- silence zustand persist SSR warnings with createJSONStorage ([2edafad](https://github.com/awaitstep/awaitstep/commit/2edafada6eb2cc5deeb16963d8b48d25730825d8))
- SSR server config falls back to PORT env for Docker ([cc81318](https://github.com/awaitstep/awaitstep/commit/cc813183f2ab0c0aed0e9d24e7efad80cc1c98a3))
- switch Docker base to node:22-slim for workerd compatibility ([24403ea](https://github.com/awaitstep/awaitstep/commit/24403eaccee9a77e8a955e3d20db06c2d642d1b7))
- uninstall UI bug, brand icons, remove local resend node ([#57](https://github.com/awaitstep/awaitstep/issues/57)) ([0788fc3](https://github.com/awaitstep/awaitstep/commit/0788fc3e3f45f7473ac4addcddc5442355e6cb55))
- use loader instead of beforeLoad for local dev flag ([ba6f5d4](https://github.com/awaitstep/awaitstep/commit/ba6f5d4136b8d3c79dcb25ff44bb667bb1e8edd2))
- use relative URLs for auth client in Docker builds ([32798df](https://github.com/awaitstep/awaitstep/commit/32798df21a6588aa14b9588dd09aad95ce4702a1))
- use valid category values in node definitions ([#62](https://github.com/awaitstep/awaitstep/issues/62)) ([415972a](https://github.com/awaitstep/awaitstep/commit/415972aec8225fa3943d047d22b9a52db872d458))
- **web:** add back navigation arrow to workflow detail layout ([0d3c9db](https://github.com/awaitstep/awaitstep/commit/0d3c9db60d81428172b8a8712f596dea181102cd))
- **web:** add label editing for branch conditions ([24e5be2](https://github.com/awaitstep/awaitstep/commit/24e5be2526258d0e88148e0eeb432834ef1b4488))
- **web:** defer CodeEditor mount in settings to prevent flash ([79d6f6f](https://github.com/awaitstep/awaitstep/commit/79d6f6f80ed3a4a2d61acbba0a2b53341820e4d5))
- **web:** eagerly import WorkflowSettings to eliminate toggle flash ([19319ae](https://github.com/awaitstep/awaitstep/commit/19319ae671df5fa3d67c3d930c89afc647aed7d9))
- **web:** isolate trigger code editor into lazy-loaded component ([e2ffb5b](https://github.com/awaitstep/awaitstep/commit/e2ffb5bf8cc37b5e26891dcf55c8c9937813faeb))
- **web:** lazy-load code editor in workflow settings to prevent flash ([4a0aef3](https://github.com/awaitstep/awaitstep/commit/4a0aef32384388836ead36497daf3f102e6ba1b1))
- **web:** lazy-load WorkflowSettings to prevent flash on toggle ([cd53ce2](https://github.com/awaitstep/awaitstep/commit/cd53ce2db3ac7598757b0ba24544eefe3c2855f8))
- **web:** make Workflows breadcrumb clickable and show workflow ID ([5690075](https://github.com/awaitstep/awaitstep/commit/569007578ac6b473d554e0cdba05be41c20c2d12))
- **web:** move back link to content area matching run detail style ([bf4af03](https://github.com/awaitstep/awaitstep/commit/bf4af03a5a0e2d7ec47f5b1e1eef5d18fc05ae2d))
- **web:** point Workflows breadcrumb to /workflows ([6fa7b5c](https://github.com/awaitstep/awaitstep/commit/6fa7b5c0ce22a09764794137d6bc883f7ef87dc8))
- **web:** replace CodeEditor with textarea for trigger code ([fb3d9b9](https://github.com/awaitstep/awaitstep/commit/fb3d9b95e759c0f844ccfe6620641f3fb7984cb0))
- **web:** reset only non-canvas state when switching workflows ([7d3fbdc](https://github.com/awaitstep/awaitstep/commit/7d3fbdcfce72a06171073ea4545eaf48af6320ca))
- **web:** reset workflow state when switching between workflows ([8facc0d](https://github.com/awaitstep/awaitstep/commit/8facc0dee31c6e136ddff057e3b8e17551299d99))
- **web:** use breadcrumb nav for workflow detail pages ([8e33397](https://github.com/awaitstep/awaitstep/commit/8e3339773ea8cca694370147aea3662827552c75))
- **web:** use breadcrumb nav on run detail page ([34a4c57](https://github.com/awaitstep/awaitstep/commit/34a4c57f54019437c8be3e9610d7e724718c3d64))
- **web:** use CSS truncate for workflow ID breadcrumb ([5e7ccb5](https://github.com/awaitstep/awaitstep/commit/5e7ccb5e10031d2e2d681636ab56e8bbac2ee25f))
- **web:** use eager CodeEditor import in workflow settings ([b23b307](https://github.com/awaitstep/awaitstep/commit/b23b3074f313db531ca09f10c4b642ab11df7ca4))
- **web:** use router.history.back() and place back link above tabs ([4ce2faa](https://github.com/awaitstep/awaitstep/commit/4ce2faa7fe760f81f262794e31aeb2e976a0cc6a))

### Refactoring

- class-based codegen for custom nodes + docs ([#70](https://github.com/awaitstep/awaitstep/issues/70)) ([1983c11](https://github.com/awaitstep/awaitstep/commit/1983c1102ca8b5c9cceb49db85ef2ef30e3d121e))
- data flow architecture, dashboard split, and cleanup ([ece826e](https://github.com/awaitstep/awaitstep/commit/ece826ed01521822bf7097e8d99155513ff8c4f9))
- decompose page components into sub-components ([bc2e3ad](https://github.com/awaitstep/awaitstep/commit/bc2e3ad2bd309489c448e228d926418c3c5767bb))
- drop generatedCode from workflow_versions ([e809ea3](https://github.com/awaitstep/awaitstep/commit/e809ea301f4cb8696d1b2d86e616044174228b6c))
- extract canvas route logic into hooks and utils ([f8349d3](https://github.com/awaitstep/awaitstep/commit/f8349d34c7e6c4bbb4ee46cd05a226daf5ad97b4))
- extract deploy dialog into hook, util, and sub-views ([97eb14f](https://github.com/awaitstep/awaitstep/commit/97eb14fb6631014f4cdce741ce1152569c51424e))
- extract static wrangler base config from dynamic generation ([0db0ed0](https://github.com/awaitstep/awaitstep/commit/0db0ed0aa5c2daaf90f328e754e9b59214ab5c2d))
- extract workflow hydration and derivation functions ([09ae4e3](https://github.com/awaitstep/awaitstep/commit/09ae4e3fcbf4fe95d88a0f47764f1e5b89bbcb25))
- extract workflow save/deploy logic into hook ([de3541c](https://github.com/awaitstep/awaitstep/commit/de3541c49868b087dabf37436e1b34af2ed34c0b))
- make worker package name configurable via APP_NAME env var ([0a01583](https://github.com/awaitstep/awaitstep/commit/0a01583fd542c9514d38154ecdf3d31d8f548319))
- migrate useBlocker to non-deprecated API ([061f158](https://github.com/awaitstep/awaitstep/commit/061f1583429606a39ec20f52969aac53364fd2bf))
- remove self-hosted Cloudflare connection flow ([8d7a45d](https://github.com/awaitstep/awaitstep/commit/8d7a45d779c51efa725a3ee30e80d47549c36f74))
- service-level nodes, tests, and production fixes ([#61](https://github.com/awaitstep/awaitstep/issues/61)) ([d5ff7fa](https://github.com/awaitstep/awaitstep/commit/d5ff7faee005ee62684fe3d27eb4aa9316d0f619))
- slim down canvas route to thin orchestrator ([2902ee2](https://github.com/awaitstep/awaitstep/commit/2902ee280a43815aa8c9da10922189dbcffdba4f))
- split canvas route into sub-components ([4c1692f](https://github.com/awaitstep/awaitstep/commit/4c1692f907bf8ca8eeca88605e7b9844a28bfb10))
- standardize Zustand store access patterns ([8256836](https://github.com/awaitstep/awaitstep/commit/8256836a0a9d0f894280deacad45ec70ddb3e093))
- stateless local dev with shared workflow preparation ([fa90e73](https://github.com/awaitstep/awaitstep/commit/fa90e73f5970fcc490353fd25c8b3c0095e24fb0))
- unified node model — all nodes follow NodeDefinition spec ([c015dd2](https://github.com/awaitstep/awaitstep/commit/c015dd299f578b15274bb0b04c22794c58440fa0))
- use npx wrangler instead of resolving wrangler binary ([2405511](https://github.com/awaitstep/awaitstep/commit/2405511f5aaa9ee3feedeea84164cd8cc5e6ad5a))
- **web:** move Entry button from toolbar to code preview header ([60b5be4](https://github.com/awaitstep/awaitstep/commit/60b5be47c6ecad310bb78e3d5b68b14875e416ec))
- **web:** simplify local dev hook and remove unused UI elements ([98d2a34](https://github.com/awaitstep/awaitstep/commit/98d2a34d060d2ad3dc4ae3f60daa7716bc1e236e))

### Performance

- replace vite-tsconfig-paths plugin with native resolve.tsconfigPaths ([7037ead](https://github.com/awaitstep/awaitstep/commit/7037ead66efdb62e420234536ef71b7c15e434cc))
- replace vite-tsconfig-paths with native Vite 8 resolution ([940032a](https://github.com/awaitstep/awaitstep/commit/940032a74872cfed113abb0b08122224c3c2de64))

### Documentation

- add Claude Code project rules ([99ee603](https://github.com/awaitstep/awaitstep/commit/99ee603c0a12eaa89e7dcf4d0f82659e0dd97729))
- add phase 1 implementation plan ([2603c97](https://github.com/awaitstep/awaitstep/commit/2603c97bedf4456fce251855cf96f87ae0643b39))
- update architecture, add custom nodes and compilation docs ([f92afc3](https://github.com/awaitstep/awaitstep/commit/f92afc3a7eb3fa213ce1418f771108704402502a))
- update architecture, READMEs, and changelog for recent features ([b4cc151](https://github.com/awaitstep/awaitstep/commit/b4cc151015b5faae4888825367b44cd1bfa539d4))

## [1.1.0-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.1-beta.1...v1.1.0-beta.1) (2026-04-02)

### Features

- **account:** conditionally render connected accounts based on enabled OAuth providers ([9124d8e](https://github.com/awaitstep/awaitstep/commit/9124d8ea829200cdba2acfc9d93261715672e87b))
- add 28 new registry nodes + audit fixes across all 44 nodes ([890dbc1](https://github.com/awaitstep/awaitstep/commit/890dbc1bc066761b4f170e495b1c33e6e4025473))
- add logo and update email branding ([ccfe0cc](https://github.com/awaitstep/awaitstep/commit/ccfe0ccc12248b46f240b6bde3dcaf0a59eac721))
- add mailgun_send_email node to registry ([#59](https://github.com/awaitstep/awaitstep/issues/59)) ([6994ff8](https://github.com/awaitstep/awaitstep/commit/6994ff82bb5af6429919c679ee87350fe454ad3e))
- add request logger, fix session rate limiting, and 404 page ([a136c7d](https://github.com/awaitstep/awaitstep/commit/a136c7dacb012662ad159c3448e9157429ad91d9))
- API key management UI and database migration ([f012f63](https://github.com/awaitstep/awaitstep/commit/f012f63d264c82776bd1aaa21e57be5a663f4610))
- API playground and endpoint documentation ([d30b531](https://github.com/awaitstep/awaitstep/commit/d30b531f582f961f207bd9f782e38b5363d4bf1f))
- **api:** API security hardening and structured logging ([f5d07a1](https://github.com/awaitstep/awaitstep/commit/f5d07a144e1aa0e004a9cf8aabad6735f1e0b3f3))
- **auth:** enable user deletion and conditional magic link plugin ([4db04ca](https://github.com/awaitstep/awaitstep/commit/4db04cab27ca2375eab66e87699e0d328e077efc))
- build-time node registry with API endpoints ([0f7c75e](https://github.com/awaitstep/awaitstep/commit/0f7c75e5a392a2245e94de34c0a446089c009c19))
- custom node improvements (deps, codegen, defaults, icons) ([4d820e2](https://github.com/awaitstep/awaitstep/commit/4d820e230385702eedb83f1a7f641093a73fbbdc))
- custom node template compilation for codegen ([3a5e4a2](https://github.com/awaitstep/awaitstep/commit/3a5e4a230ab1fa1f11b936d23736ae2211ed9aea))
- custom nodes IR foundation and dispatch hardening ([7e3bf88](https://github.com/awaitstep/awaitstep/commit/7e3bf88aaac11e851cf13d537a067cfe6c353645))
- custom nodes Phase 2 — registry-driven palette and schema-driven config ([07351b9](https://github.com/awaitstep/awaitstep/commit/07351b991a4c6beda51e5484d03caa743afacc3c))
- debounce config panel input onChange handlers ([ac1193a](https://github.com/awaitstep/awaitstep/commit/ac1193a4c764cbe9228aeee4d220413b4eae6a81))
- editable trigger code in workflow settings ([af65a3c](https://github.com/awaitstep/awaitstep/commit/af65a3c86dd12a7aa7381c781aa61515fd5d830b))
- environment variable management + missing node detection ([0d23ea9](https://github.com/awaitstep/awaitstep/commit/0d23ea9fbecffeedaff9357c71efdd223652928e))
- frontend org/project context, switcher, and setup ([1329997](https://github.com/awaitstep/awaitstep/commit/1329997d3d5647da75e1f291ae070df4b9c55315))
- local workflow testing with wrangler dev ([23d6c74](https://github.com/awaitstep/awaitstep/commit/23d6c7421709bd00c49ad3857dd341c3bb293855))
- node-author agent, /create-node skill, and authoring guide ([bde988b](https://github.com/awaitstep/awaitstep/commit/bde988b06fa0d943ebdcdfdb54a2953618a6ba62))
- node-cli with generate command and example node ([c451dc1](https://github.com/awaitstep/awaitstep/commit/c451dc1b85ec7077bf22feac6e3f20cd5ba617be))
- npm dependency support for workflows ([a532679](https://github.com/awaitstep/awaitstep/commit/a5326795bf216b7fedba51bbe29303b8b0e5e845))
- organizations and projects ownership model ([a00b23b](https://github.com/awaitstep/awaitstep/commit/a00b23b2fe2ab0d9844065719adec87fa1e90312))
- persist workflow env vars to DB and load on open ([3e043be](https://github.com/awaitstep/awaitstep/commit/3e043be7661516bc40aa7309f16aab561dace990))
- Phase 1 audit gap implementations ([afefb20](https://github.com/awaitstep/awaitstep/commit/afefb20811a7eb9d6eb6e04ac8f5936b1ec721a4))
- preview mode for codegen hides node class implementations ([a5fa0e8](https://github.com/awaitstep/awaitstep/commit/a5fa0e89ce6cb44a5cc5d089b3f027d053542f50))
- preview mode for codegen hides node class implementations ([09388ae](https://github.com/awaitstep/awaitstep/commit/09388ae0a84d36c584895dd210f82675752fee92))
- preview mode for codegen hides node class implementations ([8eb883f](https://github.com/awaitstep/awaitstep/commit/8eb883f4d68ae2e19a0f4f9af81176f3334d4876))
- preview mode for codegen hides node class implementations ([3a89b7a](https://github.com/awaitstep/awaitstep/commit/3a89b7a9f3c9bb419af29b43fed35c293cb16d0b))
- preview mode for codegen hides node class implementations ([890dbc1](https://github.com/awaitstep/awaitstep/commit/890dbc1bc066761b4f170e495b1c33e6e4025473))
- redesign homepage with handwritten hero and feature grid ([c4623ca](https://github.com/awaitstep/awaitstep/commit/c4623ca1a9ece74573fb94d0d8dd941caff449be))
- remote node registry with marketplace ([0c7e438](https://github.com/awaitstep/awaitstep/commit/0c7e4384afa9c408c4d5cdc19a5df627bf93e4d2))
- settings, security, onboarding, and code quality improvements ([58e255b](https://github.com/awaitstep/awaitstep/commit/58e255bb0ee177b8a4325dce3353342527b79254))
- smart install script with auto Caddy setup ([e24fe19](https://github.com/awaitstep/awaitstep/commit/e24fe19f69caa9d6048a01b2e4efcb7d47d358cf))
- visual canvas and deployment v0.0.1 ([4bb54fb](https://github.com/awaitstep/awaitstep/commit/4bb54fb16861fb4cd67a7880abcb84ac5b85b06b))
- **web:** add new logo and update branding colors ([947ff1c](https://github.com/awaitstep/awaitstep/commit/947ff1cc5ad323a0b7f77b91fb6a45eff5bc37c2))
- **web:** breadcrumb navigation and card list redesign ([2028f70](https://github.com/awaitstep/awaitstep/commit/2028f70b58fab1b8d9e1f3ea45738cd6c0fb156d))
- **web:** move trigger code editor to its own overlay dialog ([e5c1e6f](https://github.com/awaitstep/awaitstep/commit/e5c1e6fb807eac6b4dac30af6ad670d4e34dd21c))
- workflow versioning suite ([69b0582](https://github.com/awaitstep/awaitstep/commit/69b0582d2853fcfa30bd3947800b071c5aedb47a))

### Bug Fixes

- add packages:write permission to release workflow ([f1e1477](https://github.com/awaitstep/awaitstep/commit/f1e1477cde10c4eaf692c0d6f0d9e312875577dd))
- API security hardening and dependency patches ([494ce27](https://github.com/awaitstep/awaitstep/commit/494ce2761ff7609ac9428bb0fd6c88dcbc5554ed))
- **api:** sanitize workflow name in CF API calls for run operations ([18e3ee7](https://github.com/awaitstep/awaitstep/commit/18e3ee7afb6395ecd71e4007f1093071c85fc027))
- checksum mismatch in registry client ([#56](https://github.com/awaitstep/awaitstep/issues/56)) ([005d69d](https://github.com/awaitstep/awaitstep/commit/005d69d6165b79bf43d54bc75037e43647fe3307))
- CI workflow formatting and bug fixes ([#58](https://github.com/awaitstep/awaitstep/issues/58)) ([e213d54](https://github.com/awaitstep/awaitstep/commit/e213d547f3a0e2a848b52848d85c14f820467ca7))
- **cloudflare:** bind wrangler dev to 0.0.0.0 and remove global install ([0c49490](https://github.com/awaitstep/awaitstep/commit/0c49490788002f1fc961a6f12623f206e8c2e369))
- **codegen:** rewrite env. to this.env. inside workflow run() body ([9a01371](https://github.com/awaitstep/awaitstep/commit/9a013713855c28af7c4d3fa24e0aeaecc27dcdc2))
- commit registry index.json and upgrade CI to Node 22 ([699cfa4](https://github.com/awaitstep/awaitstep/commit/699cfa451864486e89bec394d76d43f0ec1d77fd))
- **deploy:** use wrangler secret put for secrets instead of .env file ([19bf1f0](https://github.com/awaitstep/awaitstep/commit/19bf1f057554766362b0911212d3a46e3f5606ce))
- **deploy:** write .env file for wrangler and separate secrets from vars ([4b8f374](https://github.com/awaitstep/awaitstep/commit/4b8f374c83687bd7ae5424c5cda847956bb01e5c))
- dismissable org/project dialogs with centralized guards ([0b0d0a9](https://github.com/awaitstep/awaitstep/commit/0b0d0a902801de8c5fc3bb1bdf335158edabffda))
- enable local dev routes in all environments ([bd3ff52](https://github.com/awaitstep/awaitstep/commit/bd3ff5269aab814f99f01c2cee4468638bb22823))
- enable local dev routes in all environments ([eccc273](https://github.com/awaitstep/awaitstep/commit/eccc2738554be20fba159646d8ec7989cedee39a))
- improve install.sh with interactive prompts for all config ([769d9f2](https://github.com/awaitstep/awaitstep/commit/769d9f25ff4fe02fd61de67b53a802c227e78169))
- install wrangler in Docker image for local dev support ([6b0b43f](https://github.com/awaitstep/awaitstep/commit/6b0b43f02ce5618bd61417e472adc226c15d4444))
- install wrangler in Docker image for local dev support ([5d3250e](https://github.com/awaitstep/awaitstep/commit/5d3250ed6e66453c59efb1942a39a14cab189aee))
- local dev cleanup, ENABLE_LOCAL_DEV gate, clipboard fallback ([e40d31d](https://github.com/awaitstep/awaitstep/commit/e40d31dce17862eac39fa123c2d66d9bb02ae116))
- **org-dialog:** set active organization after creation for new users ([7d2dd82](https://github.com/awaitstep/awaitstep/commit/7d2dd822c35f0d27dc1a22180ff280fd8b3001b9))
- qualify outer table column in correlated subqueries ([d837554](https://github.com/awaitstep/awaitstep/commit/d8375542506bbb35d328869e4f70fe46a214e2ca))
- resolve Dependabot security alerts for picomatch, srvx, undici ([6e871ef](https://github.com/awaitstep/awaitstep/commit/6e871effff7426ac414b24065b4bf4dd4e0ef164))
- resolve merge conflicts from main, restore dev versions ([33b1b8c](https://github.com/awaitstep/awaitstep/commit/33b1b8cb16ed287d77fb67db6efe4eb5459ba63f))
- security cleanup and persist trigger code to DB ([59700f7](https://github.com/awaitstep/awaitstep/commit/59700f70a0aaefc621cc912d8771d8abce2d1eca))
- silence zustand persist SSR warnings with createJSONStorage ([b56efa8](https://github.com/awaitstep/awaitstep/commit/b56efa83a47cca136d652148a448065eb101d4e6))
- SSR server config falls back to PORT env for Docker ([95ac6bb](https://github.com/awaitstep/awaitstep/commit/95ac6bb9b4c23cb500847a48fafd36b8918c634a))
- switch Docker base to node:22-slim for workerd compatibility ([95ecbf2](https://github.com/awaitstep/awaitstep/commit/95ecbf276c51bce80b8c09fd8d9d4512ff2475d8))
- uninstall UI bug, brand icons, remove local resend node ([#57](https://github.com/awaitstep/awaitstep/issues/57)) ([5529186](https://github.com/awaitstep/awaitstep/commit/55291868b4c08640304615fe34ddb6fa9f3cff08))
- use loader instead of beforeLoad for local dev flag ([09bd3a1](https://github.com/awaitstep/awaitstep/commit/09bd3a1524395fe587a3a374120e9513124dbd7f))
- use relative URLs for auth client in Docker builds ([3e71140](https://github.com/awaitstep/awaitstep/commit/3e7114032f4128ccb523dd435f394c6d168e2120))
- use valid category values in node definitions ([#62](https://github.com/awaitstep/awaitstep/issues/62)) ([5a5f1b0](https://github.com/awaitstep/awaitstep/commit/5a5f1b08219dfc5926e32382fd361d2de5442ab7))
- **web:** add back navigation arrow to workflow detail layout ([c8dd84e](https://github.com/awaitstep/awaitstep/commit/c8dd84eff56697a1f185491385334539f48107c0))
- **web:** add label editing for branch conditions ([357698a](https://github.com/awaitstep/awaitstep/commit/357698a2f112cdc82bef8da4028241038e0e308e))
- **web:** defer CodeEditor mount in settings to prevent flash ([725249a](https://github.com/awaitstep/awaitstep/commit/725249a82f0a988d7ec0d0769aa0e2ca3de5b3f3))
- **web:** eagerly import WorkflowSettings to eliminate toggle flash ([1371c00](https://github.com/awaitstep/awaitstep/commit/1371c00f6c0170c4c9c0e6df757b3a3f17e409d2))
- **web:** isolate trigger code editor into lazy-loaded component ([08a8b86](https://github.com/awaitstep/awaitstep/commit/08a8b8673f0c2367aa8fbba716dec5d21d7d25b6))
- **web:** lazy-load code editor in workflow settings to prevent flash ([83dada2](https://github.com/awaitstep/awaitstep/commit/83dada254f8d8be7af97c9dace2f71d7b3719b7f))
- **web:** lazy-load WorkflowSettings to prevent flash on toggle ([6d67b92](https://github.com/awaitstep/awaitstep/commit/6d67b9286f884a8a89f813cec5729baac97ce266))
- **web:** make Workflows breadcrumb clickable and show workflow ID ([d948d14](https://github.com/awaitstep/awaitstep/commit/d948d140f34af941a895ff2697d3f79b1506d655))
- **web:** move back link to content area matching run detail style ([0653321](https://github.com/awaitstep/awaitstep/commit/065332191784e34c1d026aff22653c8ebb052f38))
- **web:** point Workflows breadcrumb to /workflows ([eb2d035](https://github.com/awaitstep/awaitstep/commit/eb2d03546eac7492c52b43047f681622178b83f7))
- **web:** replace CodeEditor with textarea for trigger code ([815f4d1](https://github.com/awaitstep/awaitstep/commit/815f4d14ee17113f06fcb2480554c8eeba55a1e3))
- **web:** reset only non-canvas state when switching workflows ([b138582](https://github.com/awaitstep/awaitstep/commit/b13858240e532f6ec27047af666b52b095f1d4d4))
- **web:** reset workflow state when switching between workflows ([d55ee6e](https://github.com/awaitstep/awaitstep/commit/d55ee6e29d3ca95df209b8b98007e17ce22ff2d6))
- **web:** use breadcrumb nav for workflow detail pages ([b108100](https://github.com/awaitstep/awaitstep/commit/b1081005d69a84404134c3b620ff25a373d99d40))
- **web:** use breadcrumb nav on run detail page ([b917239](https://github.com/awaitstep/awaitstep/commit/b9172392deb3b9e7e701a3a35b2f0e2db1a13c75))
- **web:** use CSS truncate for workflow ID breadcrumb ([6325ebf](https://github.com/awaitstep/awaitstep/commit/6325ebf63926917d80c0a65a789d36c6b83ad634))
- **web:** use eager CodeEditor import in workflow settings ([74297cd](https://github.com/awaitstep/awaitstep/commit/74297cd72ddc9ff6dc579e77ee019566b5755158))
- **web:** use router.history.back() and place back link above tabs ([857b2c1](https://github.com/awaitstep/awaitstep/commit/857b2c1da13a36d41026649a386601ef0a36b4f8))

### Refactoring

- class-based codegen for custom nodes + docs ([#70](https://github.com/awaitstep/awaitstep/issues/70)) ([994cbbc](https://github.com/awaitstep/awaitstep/commit/994cbbc543207ead5b4738acb30f82dea790bf16))
- data flow architecture, dashboard split, and cleanup ([4daa79c](https://github.com/awaitstep/awaitstep/commit/4daa79c8186086e1d134615744fbfbbd24a5cc40))
- decompose page components into sub-components ([3c5c364](https://github.com/awaitstep/awaitstep/commit/3c5c36488ca45fbab5521622534260c7deaa0272))
- drop generatedCode from workflow_versions ([c83d819](https://github.com/awaitstep/awaitstep/commit/c83d8198a2fe629cff118e2b0691841b8c9b519a))
- extract canvas route logic into hooks and utils ([fdcfb47](https://github.com/awaitstep/awaitstep/commit/fdcfb47ad726a6d60772ec6896c514edee75e766))
- extract deploy dialog into hook, util, and sub-views ([9832375](https://github.com/awaitstep/awaitstep/commit/9832375b9daf3f4aae18aa529998db31a4361e18))
- extract static wrangler base config from dynamic generation ([2a8a4ef](https://github.com/awaitstep/awaitstep/commit/2a8a4ef7176e6e4d475edf0ac9a1ddd863aa4e29))
- extract workflow hydration and derivation functions ([f75735a](https://github.com/awaitstep/awaitstep/commit/f75735ab8abe4513faec3bba531996d71fdfbcc8))
- extract workflow save/deploy logic into hook ([06fffa8](https://github.com/awaitstep/awaitstep/commit/06fffa8543516ae1eef18d561fb09549cf6e18bb))
- make worker package name configurable via APP_NAME env var ([cb6ca5b](https://github.com/awaitstep/awaitstep/commit/cb6ca5be1646d76fcdecfc2c58b160f281b280ce))
- migrate useBlocker to non-deprecated API ([5365d05](https://github.com/awaitstep/awaitstep/commit/5365d05ef60789a14684a93c241e2ecc7b9cf4e0))
- remove self-hosted Cloudflare connection flow ([6c0bb86](https://github.com/awaitstep/awaitstep/commit/6c0bb86ca1c026fc0a3117a64bdc06a41290db15))
- service-level nodes, tests, and production fixes ([#61](https://github.com/awaitstep/awaitstep/issues/61)) ([ac18481](https://github.com/awaitstep/awaitstep/commit/ac18481161c49ac864f412992652421714ed6106))
- slim down canvas route to thin orchestrator ([993a283](https://github.com/awaitstep/awaitstep/commit/993a2830d9cf9757667ccf0c120fa6ec2278349d))
- split canvas route into sub-components ([ad5bf4c](https://github.com/awaitstep/awaitstep/commit/ad5bf4cf780d8c4ad1c3be47e57be14e13d3167b))
- standardize Zustand store access patterns ([8006f46](https://github.com/awaitstep/awaitstep/commit/8006f467b0e611ecf37e8429be7f46b8f607d46b))
- stateless local dev with shared workflow preparation ([a762713](https://github.com/awaitstep/awaitstep/commit/a7627136afb89c595bafb026de3eb061d9a066e3))
- unified node model — all nodes follow NodeDefinition spec ([41bcd17](https://github.com/awaitstep/awaitstep/commit/41bcd179bc435182508837bfe6f77b3f831b98fe))
- use npx wrangler instead of resolving wrangler binary ([2fa554d](https://github.com/awaitstep/awaitstep/commit/2fa554d98df8cdb466ddd3ed640583a43a270215))
- **web:** move Entry button from toolbar to code preview header ([7dc7a3e](https://github.com/awaitstep/awaitstep/commit/7dc7a3eb746a1f1375f9842bfb9de8bbdad5ab6c))
- **web:** simplify local dev hook and remove unused UI elements ([100cd38](https://github.com/awaitstep/awaitstep/commit/100cd381be8941640f3bca4c91f0a8c7ec3e1d43))

### Performance

- replace vite-tsconfig-paths plugin with native resolve.tsconfigPaths ([1a0bec5](https://github.com/awaitstep/awaitstep/commit/1a0bec5490dc566cab4621c0eae0d4d97b2c0341))
- replace vite-tsconfig-paths with native Vite 8 resolution ([06b3d11](https://github.com/awaitstep/awaitstep/commit/06b3d117c3e1024749ff5dd9db05f78bdf7ab9fc))

### Documentation

- add Claude Code project rules ([99ee603](https://github.com/awaitstep/awaitstep/commit/99ee603c0a12eaa89e7dcf4d0f82659e0dd97729))
- add phase 1 implementation plan ([2603c97](https://github.com/awaitstep/awaitstep/commit/2603c97bedf4456fce251855cf96f87ae0643b39))
- update architecture, add custom nodes and compilation docs ([ecaf180](https://github.com/awaitstep/awaitstep/commit/ecaf18023695617ba2f4fb83053783c558dc25b8))
- update architecture, READMEs, and changelog for recent features ([8e6def7](https://github.com/awaitstep/awaitstep/commit/8e6def76e53dadb251f47ba12c9358e069c18531))

## [1.0.1-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.0-beta.1...v1.0.1-beta.1) (2026-04-01)

### Features

- **account:** conditionally render connected accounts based on enabled OAuth providers ([9124d8e](https://github.com/awaitstep/awaitstep/commit/9124d8ea829200cdba2acfc9d93261715672e87b))
- add 28 new registry nodes + audit fixes across all 44 nodes ([890dbc1](https://github.com/awaitstep/awaitstep/commit/890dbc1bc066761b4f170e495b1c33e6e4025473))
- add mailgun_send_email node to registry ([#59](https://github.com/awaitstep/awaitstep/issues/59)) ([6994ff8](https://github.com/awaitstep/awaitstep/commit/6994ff82bb5af6429919c679ee87350fe454ad3e))
- add request logger, fix session rate limiting, and 404 page ([a136c7d](https://github.com/awaitstep/awaitstep/commit/a136c7dacb012662ad159c3448e9157429ad91d9))
- API key management UI and database migration ([f012f63](https://github.com/awaitstep/awaitstep/commit/f012f63d264c82776bd1aaa21e57be5a663f4610))
- API playground and endpoint documentation ([d30b531](https://github.com/awaitstep/awaitstep/commit/d30b531f582f961f207bd9f782e38b5363d4bf1f))
- **api:** API security hardening and structured logging ([f5d07a1](https://github.com/awaitstep/awaitstep/commit/f5d07a144e1aa0e004a9cf8aabad6735f1e0b3f3))
- **auth:** enable user deletion and conditional magic link plugin ([4db04ca](https://github.com/awaitstep/awaitstep/commit/4db04cab27ca2375eab66e87699e0d328e077efc))
- build-time node registry with API endpoints ([0f7c75e](https://github.com/awaitstep/awaitstep/commit/0f7c75e5a392a2245e94de34c0a446089c009c19))
- custom node improvements (deps, codegen, defaults, icons) ([4d820e2](https://github.com/awaitstep/awaitstep/commit/4d820e230385702eedb83f1a7f641093a73fbbdc))
- custom node template compilation for codegen ([3a5e4a2](https://github.com/awaitstep/awaitstep/commit/3a5e4a230ab1fa1f11b936d23736ae2211ed9aea))
- custom nodes IR foundation and dispatch hardening ([7e3bf88](https://github.com/awaitstep/awaitstep/commit/7e3bf88aaac11e851cf13d537a067cfe6c353645))
- custom nodes Phase 2 — registry-driven palette and schema-driven config ([07351b9](https://github.com/awaitstep/awaitstep/commit/07351b991a4c6beda51e5484d03caa743afacc3c))
- debounce config panel input onChange handlers ([ac1193a](https://github.com/awaitstep/awaitstep/commit/ac1193a4c764cbe9228aeee4d220413b4eae6a81))
- editable trigger code in workflow settings ([af65a3c](https://github.com/awaitstep/awaitstep/commit/af65a3c86dd12a7aa7381c781aa61515fd5d830b))
- environment variable management + missing node detection ([0d23ea9](https://github.com/awaitstep/awaitstep/commit/0d23ea9fbecffeedaff9357c71efdd223652928e))
- frontend org/project context, switcher, and setup ([1329997](https://github.com/awaitstep/awaitstep/commit/1329997d3d5647da75e1f291ae070df4b9c55315))
- local workflow testing with wrangler dev ([23d6c74](https://github.com/awaitstep/awaitstep/commit/23d6c7421709bd00c49ad3857dd341c3bb293855))
- node-author agent, /create-node skill, and authoring guide ([bde988b](https://github.com/awaitstep/awaitstep/commit/bde988b06fa0d943ebdcdfdb54a2953618a6ba62))
- node-cli with generate command and example node ([c451dc1](https://github.com/awaitstep/awaitstep/commit/c451dc1b85ec7077bf22feac6e3f20cd5ba617be))
- npm dependency support for workflows ([a532679](https://github.com/awaitstep/awaitstep/commit/a5326795bf216b7fedba51bbe29303b8b0e5e845))
- organizations and projects ownership model ([a00b23b](https://github.com/awaitstep/awaitstep/commit/a00b23b2fe2ab0d9844065719adec87fa1e90312))
- persist workflow env vars to DB and load on open ([3e043be](https://github.com/awaitstep/awaitstep/commit/3e043be7661516bc40aa7309f16aab561dace990))
- Phase 1 audit gap implementations ([afefb20](https://github.com/awaitstep/awaitstep/commit/afefb20811a7eb9d6eb6e04ac8f5936b1ec721a4))
- preview mode for codegen hides node class implementations ([a5fa0e8](https://github.com/awaitstep/awaitstep/commit/a5fa0e89ce6cb44a5cc5d089b3f027d053542f50))
- preview mode for codegen hides node class implementations ([09388ae](https://github.com/awaitstep/awaitstep/commit/09388ae0a84d36c584895dd210f82675752fee92))
- preview mode for codegen hides node class implementations ([8eb883f](https://github.com/awaitstep/awaitstep/commit/8eb883f4d68ae2e19a0f4f9af81176f3334d4876))
- preview mode for codegen hides node class implementations ([3a89b7a](https://github.com/awaitstep/awaitstep/commit/3a89b7a9f3c9bb419af29b43fed35c293cb16d0b))
- preview mode for codegen hides node class implementations ([890dbc1](https://github.com/awaitstep/awaitstep/commit/890dbc1bc066761b4f170e495b1c33e6e4025473))
- redesign homepage with handwritten hero and feature grid ([c4623ca](https://github.com/awaitstep/awaitstep/commit/c4623ca1a9ece74573fb94d0d8dd941caff449be))
- remote node registry with marketplace ([0c7e438](https://github.com/awaitstep/awaitstep/commit/0c7e4384afa9c408c4d5cdc19a5df627bf93e4d2))
- settings, security, onboarding, and code quality improvements ([58e255b](https://github.com/awaitstep/awaitstep/commit/58e255bb0ee177b8a4325dce3353342527b79254))
- smart install script with auto Caddy setup ([e24fe19](https://github.com/awaitstep/awaitstep/commit/e24fe19f69caa9d6048a01b2e4efcb7d47d358cf))
- visual canvas and deployment v0.0.1 ([4bb54fb](https://github.com/awaitstep/awaitstep/commit/4bb54fb16861fb4cd67a7880abcb84ac5b85b06b))
- **web:** breadcrumb navigation and card list redesign ([2028f70](https://github.com/awaitstep/awaitstep/commit/2028f70b58fab1b8d9e1f3ea45738cd6c0fb156d))
- **web:** move trigger code editor to its own overlay dialog ([e5c1e6f](https://github.com/awaitstep/awaitstep/commit/e5c1e6fb807eac6b4dac30af6ad670d4e34dd21c))
- workflow versioning suite ([69b0582](https://github.com/awaitstep/awaitstep/commit/69b0582d2853fcfa30bd3947800b071c5aedb47a))

### Bug Fixes

- add packages:write permission to release workflow ([f1e1477](https://github.com/awaitstep/awaitstep/commit/f1e1477cde10c4eaf692c0d6f0d9e312875577dd))
- API security hardening and dependency patches ([494ce27](https://github.com/awaitstep/awaitstep/commit/494ce2761ff7609ac9428bb0fd6c88dcbc5554ed))
- **api:** sanitize workflow name in CF API calls for run operations ([18e3ee7](https://github.com/awaitstep/awaitstep/commit/18e3ee7afb6395ecd71e4007f1093071c85fc027))
- checksum mismatch in registry client ([#56](https://github.com/awaitstep/awaitstep/issues/56)) ([005d69d](https://github.com/awaitstep/awaitstep/commit/005d69d6165b79bf43d54bc75037e43647fe3307))
- CI workflow formatting and bug fixes ([#58](https://github.com/awaitstep/awaitstep/issues/58)) ([e213d54](https://github.com/awaitstep/awaitstep/commit/e213d547f3a0e2a848b52848d85c14f820467ca7))
- **cloudflare:** bind wrangler dev to 0.0.0.0 and remove global install ([0c49490](https://github.com/awaitstep/awaitstep/commit/0c49490788002f1fc961a6f12623f206e8c2e369))
- **codegen:** rewrite env. to this.env. inside workflow run() body ([9a01371](https://github.com/awaitstep/awaitstep/commit/9a013713855c28af7c4d3fa24e0aeaecc27dcdc2))
- commit registry index.json and upgrade CI to Node 22 ([699cfa4](https://github.com/awaitstep/awaitstep/commit/699cfa451864486e89bec394d76d43f0ec1d77fd))
- **deploy:** use wrangler secret put for secrets instead of .env file ([19bf1f0](https://github.com/awaitstep/awaitstep/commit/19bf1f057554766362b0911212d3a46e3f5606ce))
- **deploy:** write .env file for wrangler and separate secrets from vars ([4b8f374](https://github.com/awaitstep/awaitstep/commit/4b8f374c83687bd7ae5424c5cda847956bb01e5c))
- dismissable org/project dialogs with centralized guards ([0b0d0a9](https://github.com/awaitstep/awaitstep/commit/0b0d0a902801de8c5fc3bb1bdf335158edabffda))
- enable local dev routes in all environments ([bd3ff52](https://github.com/awaitstep/awaitstep/commit/bd3ff5269aab814f99f01c2cee4468638bb22823))
- enable local dev routes in all environments ([eccc273](https://github.com/awaitstep/awaitstep/commit/eccc2738554be20fba159646d8ec7989cedee39a))
- improve install.sh with interactive prompts for all config ([769d9f2](https://github.com/awaitstep/awaitstep/commit/769d9f25ff4fe02fd61de67b53a802c227e78169))
- install wrangler in Docker image for local dev support ([6b0b43f](https://github.com/awaitstep/awaitstep/commit/6b0b43f02ce5618bd61417e472adc226c15d4444))
- install wrangler in Docker image for local dev support ([5d3250e](https://github.com/awaitstep/awaitstep/commit/5d3250ed6e66453c59efb1942a39a14cab189aee))
- local dev cleanup, ENABLE_LOCAL_DEV gate, clipboard fallback ([e40d31d](https://github.com/awaitstep/awaitstep/commit/e40d31dce17862eac39fa123c2d66d9bb02ae116))
- **org-dialog:** set active organization after creation for new users ([7d2dd82](https://github.com/awaitstep/awaitstep/commit/7d2dd822c35f0d27dc1a22180ff280fd8b3001b9))
- qualify outer table column in correlated subqueries ([d837554](https://github.com/awaitstep/awaitstep/commit/d8375542506bbb35d328869e4f70fe46a214e2ca))
- resolve Dependabot security alerts for picomatch, srvx, undici ([6e871ef](https://github.com/awaitstep/awaitstep/commit/6e871effff7426ac414b24065b4bf4dd4e0ef164))
- resolve merge conflicts from main, restore dev versions ([33b1b8c](https://github.com/awaitstep/awaitstep/commit/33b1b8cb16ed287d77fb67db6efe4eb5459ba63f))
- security cleanup and persist trigger code to DB ([59700f7](https://github.com/awaitstep/awaitstep/commit/59700f70a0aaefc621cc912d8771d8abce2d1eca))
- silence zustand persist SSR warnings with createJSONStorage ([b56efa8](https://github.com/awaitstep/awaitstep/commit/b56efa83a47cca136d652148a448065eb101d4e6))
- SSR server config falls back to PORT env for Docker ([95ac6bb](https://github.com/awaitstep/awaitstep/commit/95ac6bb9b4c23cb500847a48fafd36b8918c634a))
- switch Docker base to node:22-slim for workerd compatibility ([95ecbf2](https://github.com/awaitstep/awaitstep/commit/95ecbf276c51bce80b8c09fd8d9d4512ff2475d8))
- uninstall UI bug, brand icons, remove local resend node ([#57](https://github.com/awaitstep/awaitstep/issues/57)) ([5529186](https://github.com/awaitstep/awaitstep/commit/55291868b4c08640304615fe34ddb6fa9f3cff08))
- use loader instead of beforeLoad for local dev flag ([09bd3a1](https://github.com/awaitstep/awaitstep/commit/09bd3a1524395fe587a3a374120e9513124dbd7f))
- use relative URLs for auth client in Docker builds ([3e71140](https://github.com/awaitstep/awaitstep/commit/3e7114032f4128ccb523dd435f394c6d168e2120))
- use valid category values in node definitions ([#62](https://github.com/awaitstep/awaitstep/issues/62)) ([5a5f1b0](https://github.com/awaitstep/awaitstep/commit/5a5f1b08219dfc5926e32382fd361d2de5442ab7))
- **web:** add back navigation arrow to workflow detail layout ([c8dd84e](https://github.com/awaitstep/awaitstep/commit/c8dd84eff56697a1f185491385334539f48107c0))
- **web:** add label editing for branch conditions ([357698a](https://github.com/awaitstep/awaitstep/commit/357698a2f112cdc82bef8da4028241038e0e308e))
- **web:** defer CodeEditor mount in settings to prevent flash ([725249a](https://github.com/awaitstep/awaitstep/commit/725249a82f0a988d7ec0d0769aa0e2ca3de5b3f3))
- **web:** eagerly import WorkflowSettings to eliminate toggle flash ([1371c00](https://github.com/awaitstep/awaitstep/commit/1371c00f6c0170c4c9c0e6df757b3a3f17e409d2))
- **web:** isolate trigger code editor into lazy-loaded component ([08a8b86](https://github.com/awaitstep/awaitstep/commit/08a8b8673f0c2367aa8fbba716dec5d21d7d25b6))
- **web:** lazy-load code editor in workflow settings to prevent flash ([83dada2](https://github.com/awaitstep/awaitstep/commit/83dada254f8d8be7af97c9dace2f71d7b3719b7f))
- **web:** lazy-load WorkflowSettings to prevent flash on toggle ([6d67b92](https://github.com/awaitstep/awaitstep/commit/6d67b9286f884a8a89f813cec5729baac97ce266))
- **web:** make Workflows breadcrumb clickable and show workflow ID ([d948d14](https://github.com/awaitstep/awaitstep/commit/d948d140f34af941a895ff2697d3f79b1506d655))
- **web:** move back link to content area matching run detail style ([0653321](https://github.com/awaitstep/awaitstep/commit/065332191784e34c1d026aff22653c8ebb052f38))
- **web:** point Workflows breadcrumb to /workflows ([eb2d035](https://github.com/awaitstep/awaitstep/commit/eb2d03546eac7492c52b43047f681622178b83f7))
- **web:** replace CodeEditor with textarea for trigger code ([815f4d1](https://github.com/awaitstep/awaitstep/commit/815f4d14ee17113f06fcb2480554c8eeba55a1e3))
- **web:** reset only non-canvas state when switching workflows ([b138582](https://github.com/awaitstep/awaitstep/commit/b13858240e532f6ec27047af666b52b095f1d4d4))
- **web:** reset workflow state when switching between workflows ([d55ee6e](https://github.com/awaitstep/awaitstep/commit/d55ee6e29d3ca95df209b8b98007e17ce22ff2d6))
- **web:** use breadcrumb nav for workflow detail pages ([b108100](https://github.com/awaitstep/awaitstep/commit/b1081005d69a84404134c3b620ff25a373d99d40))
- **web:** use breadcrumb nav on run detail page ([b917239](https://github.com/awaitstep/awaitstep/commit/b9172392deb3b9e7e701a3a35b2f0e2db1a13c75))
- **web:** use CSS truncate for workflow ID breadcrumb ([6325ebf](https://github.com/awaitstep/awaitstep/commit/6325ebf63926917d80c0a65a789d36c6b83ad634))
- **web:** use eager CodeEditor import in workflow settings ([74297cd](https://github.com/awaitstep/awaitstep/commit/74297cd72ddc9ff6dc579e77ee019566b5755158))
- **web:** use router.history.back() and place back link above tabs ([857b2c1](https://github.com/awaitstep/awaitstep/commit/857b2c1da13a36d41026649a386601ef0a36b4f8))

### Refactoring

- class-based codegen for custom nodes + docs ([#70](https://github.com/awaitstep/awaitstep/issues/70)) ([994cbbc](https://github.com/awaitstep/awaitstep/commit/994cbbc543207ead5b4738acb30f82dea790bf16))
- data flow architecture, dashboard split, and cleanup ([4daa79c](https://github.com/awaitstep/awaitstep/commit/4daa79c8186086e1d134615744fbfbbd24a5cc40))
- decompose page components into sub-components ([3c5c364](https://github.com/awaitstep/awaitstep/commit/3c5c36488ca45fbab5521622534260c7deaa0272))
- drop generatedCode from workflow_versions ([c83d819](https://github.com/awaitstep/awaitstep/commit/c83d8198a2fe629cff118e2b0691841b8c9b519a))
- extract canvas route logic into hooks and utils ([fdcfb47](https://github.com/awaitstep/awaitstep/commit/fdcfb47ad726a6d60772ec6896c514edee75e766))
- extract deploy dialog into hook, util, and sub-views ([9832375](https://github.com/awaitstep/awaitstep/commit/9832375b9daf3f4aae18aa529998db31a4361e18))
- extract static wrangler base config from dynamic generation ([2a8a4ef](https://github.com/awaitstep/awaitstep/commit/2a8a4ef7176e6e4d475edf0ac9a1ddd863aa4e29))
- extract workflow hydration and derivation functions ([f75735a](https://github.com/awaitstep/awaitstep/commit/f75735ab8abe4513faec3bba531996d71fdfbcc8))
- extract workflow save/deploy logic into hook ([06fffa8](https://github.com/awaitstep/awaitstep/commit/06fffa8543516ae1eef18d561fb09549cf6e18bb))
- make worker package name configurable via APP_NAME env var ([cb6ca5b](https://github.com/awaitstep/awaitstep/commit/cb6ca5be1646d76fcdecfc2c58b160f281b280ce))
- migrate useBlocker to non-deprecated API ([5365d05](https://github.com/awaitstep/awaitstep/commit/5365d05ef60789a14684a93c241e2ecc7b9cf4e0))
- remove self-hosted Cloudflare connection flow ([6c0bb86](https://github.com/awaitstep/awaitstep/commit/6c0bb86ca1c026fc0a3117a64bdc06a41290db15))
- service-level nodes, tests, and production fixes ([#61](https://github.com/awaitstep/awaitstep/issues/61)) ([ac18481](https://github.com/awaitstep/awaitstep/commit/ac18481161c49ac864f412992652421714ed6106))
- slim down canvas route to thin orchestrator ([993a283](https://github.com/awaitstep/awaitstep/commit/993a2830d9cf9757667ccf0c120fa6ec2278349d))
- split canvas route into sub-components ([ad5bf4c](https://github.com/awaitstep/awaitstep/commit/ad5bf4cf780d8c4ad1c3be47e57be14e13d3167b))
- standardize Zustand store access patterns ([8006f46](https://github.com/awaitstep/awaitstep/commit/8006f467b0e611ecf37e8429be7f46b8f607d46b))
- stateless local dev with shared workflow preparation ([a762713](https://github.com/awaitstep/awaitstep/commit/a7627136afb89c595bafb026de3eb061d9a066e3))
- unified node model — all nodes follow NodeDefinition spec ([41bcd17](https://github.com/awaitstep/awaitstep/commit/41bcd179bc435182508837bfe6f77b3f831b98fe))
- use npx wrangler instead of resolving wrangler binary ([2fa554d](https://github.com/awaitstep/awaitstep/commit/2fa554d98df8cdb466ddd3ed640583a43a270215))
- **web:** move Entry button from toolbar to code preview header ([7dc7a3e](https://github.com/awaitstep/awaitstep/commit/7dc7a3eb746a1f1375f9842bfb9de8bbdad5ab6c))
- **web:** simplify local dev hook and remove unused UI elements ([100cd38](https://github.com/awaitstep/awaitstep/commit/100cd381be8941640f3bca4c91f0a8c7ec3e1d43))

### Documentation

- add Claude Code project rules ([99ee603](https://github.com/awaitstep/awaitstep/commit/99ee603c0a12eaa89e7dcf4d0f82659e0dd97729))
- add phase 1 implementation plan ([2603c97](https://github.com/awaitstep/awaitstep/commit/2603c97bedf4456fce251855cf96f87ae0643b39))
- update architecture, add custom nodes and compilation docs ([ecaf180](https://github.com/awaitstep/awaitstep/commit/ecaf18023695617ba2f4fb83053783c558dc25b8))
- update architecture, READMEs, and changelog for recent features ([8e6def7](https://github.com/awaitstep/awaitstep/commit/8e6def76e53dadb251f47ba12c9358e069c18531))

## [1.0.4-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.3-beta.1...v1.0.4-beta.1) (2026-04-01)

### Bug Fixes

- install wrangler in Docker image for local dev support ([6b0b43f](https://github.com/awaitstep/awaitstep/commit/6b0b43f02ce5618bd61417e472adc226c15d4444))

## [1.0.3-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.2-beta.1...v1.0.3-beta.1) (2026-04-01)

### Bug Fixes

- enable local dev routes in all environments ([bd3ff52](https://github.com/awaitstep/awaitstep/commit/bd3ff5269aab814f99f01c2cee4468638bb22823))

## [1.0.2-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.1-beta.1...v1.0.2-beta.1) (2026-03-31)

### Bug Fixes

- SSR server config falls back to PORT env for Docker ([95ac6bb](https://github.com/awaitstep/awaitstep/commit/95ac6bb9b4c23cb500847a48fafd36b8918c634a))

## [1.0.1-beta.1](https://github.com/awaitstep/awaitstep/compare/v1.0.0-beta.1...v1.0.1-beta.1) (2026-03-31)

### Bug Fixes

- add packages:write permission to release workflow ([f1e1477](https://github.com/awaitstep/awaitstep/commit/f1e1477cde10c4eaf692c0d6f0d9e312875577dd))
- improve install.sh with interactive prompts for all config ([769d9f2](https://github.com/awaitstep/awaitstep/commit/769d9f25ff4fe02fd61de67b53a802c227e78169))
- use relative URLs for auth client in Docker builds ([3e71140](https://github.com/awaitstep/awaitstep/commit/3e7114032f4128ccb523dd435f394c6d168e2120))

## [1.0.0-beta.1] - 2026-03-31

### Added

- **IR**: TriggerConfig type (http, cron, event, manual) as optional field on WorkflowIR
- **IR**: `nodeId` field on ValidationError for mapping errors to canvas nodes
- **Codegen**: `verifyCredentials()` method on WorkflowProvider interface
- **Codegen**: `destroy()` method on WorkflowProvider interface
- **Provider-Cloudflare**: Token verification via `CloudflareAPI.verifyToken()`
- **Provider-Cloudflare**: `destroy()` implementation delegating to wrangler
- **DB**: `TokenCrypto` interface for runtime-agnostic token encryption
- **DB**: AES-256-GCM encryption for API tokens at rest (Web Crypto API)
- **DB**: `deleteDeploymentsByWorkflow()` for cleanup on takedown
- **API**: Pre-deploy validation — IR validation + credential check before deploy
- **API**: `TOKEN_ENCRYPTION_KEY` required environment variable
- **Web**: IR JSON toggle on code preview panel
- **Web**: Copy-to-clipboard on code preview
- **Web**: Trigger dialog with JSON payload editor and real-time validation
- **Web**: Quick-copy curl command on deploy success and trigger dialog
- **Web**: Step status visualization on canvas during runs (complete/running/errored/pending)
- **Web**: Read-only canvas preview on run detail page
- **Web**: Run overlay store for per-node step status
- **Web**: Enhanced error display with name/message/stack and collapsible raw JSON
- **Web**: Workflow status badges on dashboard (draft/deployed/error)
- **Web**: `triggerWorkflow()` in API client
- Architecture diagram in `docs/architecture.md`
- **IR**: `NodeRegistry` class for managing node definitions at runtime
- **IR**: Bundled node definitions for all builtin types
- **Node-CLI**: `@awaitstep/node-cli` package for authoring custom node definitions with validation, template compilation, and registry bundling
- **DB**: `env_vars` table for global encrypted environment variables (unique per user+name)
- **DB**: `workflows.envVars` JSON column for workflow-level env vars
- **DB**: `resolveEnvVars()` resolves `{{global.env.NAME}}` references at query time
- **DB**: `api_keys` table with scoped authentication (read/write/deploy)
- **API**: `GET/POST/PATCH/DELETE /env-vars` routes for global env var management
- **API**: Deploy-time env var resolution and validation — blocks deploy on missing/unresolved vars
- **API**: `GET /nodes`, `GET /nodes/:id`, `GET /nodes/templates` — node registry endpoints
- **API**: `GET/POST/DELETE /api-keys` — scoped API key management (session-only)
- **Codegen**: `envVars` field on `ProviderConfig` for deploy-time injection
- **Codegen**: `{{env.NAME}}` in node config fields emits bare `env.NAME` runtime references
- **Codegen**: Generated `interface Env` auto-includes env var names from node data
- **Provider-Cloudflare**: Wrangler config `vars` for injecting env vars into Workers
- **Web**: Global env vars management page (Resources → Environment Variables) with textarea `.env` editor
- **Web**: Workflow env vars section in settings panel with `{{global.env.NAME}}` link button
- **Web**: Missing node detection — amber warning dot on canvas, destructive hint in config panel, validation error blocking deploy
- **Web**: Editable trigger code in workflow settings
- **Web**: Node registry context — loads bundled + custom node definitions from API
- **Web**: Schema-driven config panel for custom nodes via `DynamicFields`
- **Web**: Debounced input handlers on config panel fields
- **Web**: API key management page

### Changed

- License changed from MIT to Apache License 2.0
- CONTRIBUTING.md updated with env setup instructions
- PR template simplified with package checkboxes
- Takedown route now cleans up deployment records from database
- Deploy routes use `adapter.validate()` and `adapter.verifyCredentials()` instead of inline checks
- `WorkflowProvider.generate()` accepts optional `ProviderConfig` parameter for env var injection
- `EnvBinding.type` reduced to `kv`/`d1`/`r2`/`service` — secrets/variables moved to workflow env vars

### Fixed

- Deployment records are now deleted when a workflow is taken down

## [0.0.1] - 2026-03-16

### Added

- Initial monorepo scaffold with pnpm workspaces and Turborepo
- `@awaitstep/ir`: WorkflowIR types, Zod schemas, validation, serialization, expression system
- `@awaitstep/codegen`: DAG traversal, code generation framework, provider interface, esbuild transpilation
- `@awaitstep/provider-cloudflare`: Cloudflare Workflows adapter, wrangler deploy, resource browsers (KV, D1, R2)
- `@awaitstep/db`: Drizzle ORM schema for SQLite and PostgreSQL, database adapter
- `@awaitstep/api`: Hono API server with auth (GitHub, Google, Magic Links), workflow CRUD, deploy streaming (SSE), run management, resource browsing
- `@awaitstep/web`: TanStack Start frontend with ReactFlow canvas, node palette, drag-drop, edge proximity insertion, Monaco code editor, node config panel, validation panel, code preview, deploy dialog, run monitoring, workflow templates (20+), path simulation engine
- CI pipeline with GitHub Actions (type-check, lint, test)
- Authentication via better-auth (GitHub, Google OAuth, Magic Links)
- Self-hosted connection support (env var based)
- Local auto-save persistence (localStorage)
