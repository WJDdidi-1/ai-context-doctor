'use strict';

// 0.8.0 labelled every path containing "deploy" (docs/deploying/gunicorn.rst
// among them). The first 0.9.0 cut removed the label from deploy.sh and
// deployment.py as well, which went too far: those are deployment scripts, and
// the review hint is their only marker. These tests fix the restored rule.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scanRepository, classifyPath, isDeploymentScript, SCRIPT_EXTENSIONS } = require('../lib');

const labelled = (file) => classifyPath(file, 10).review?.reason === 'deployment script';

function scanReview(t, names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-deploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of names) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'x\n');
  }
  return scanRepository(root).review.map((item) => item.path).sort();
}

test('a deploy* name with a script extension is a deployment script: deploy.sh, scripts/deploy.py, deployment.py', (t) => {
  // Expected: all three carry the review hint "deployment script". They are
  // the scripts 0.8.0 named and the first 0.9.0 cut stopped naming.
  const names = ['deploy.sh', 'scripts/deploy.py', 'deployment.py'];
  assert.deepEqual(scanReview(t, names), [...names].sort());
});

test('the name rule is word by word, case-insensitive, with - _ . as separators', (t) => {
  // Expected: a word that starts with deploy (deploy-prod.sh, deployment.sh),
  // ends with deploy (prod-deploy.sh, release_deploy.rb, redeploy.sh) or is
  // deployment* (deployment.py), in any case, is a deployment name.
  const names = [
    'DEPLOY.sh', 'deploy-prod.sh', 'deploy.prod.sh', 'deploy_all.sh', 'deployment.sh',
    'prod-deploy.sh', 'prod-deploy-all.sh', 'release_deploy.rb', 'redeploy.sh', 'auto_deploy.pl'
  ];
  assert.deepEqual(scanReview(t, names), [...names].sort());
  // A word that only contains deploy is not a deployment name.
  for (const name of ['xdeployy.sh', 'ploy.sh', 'Makefile']) {
    assert.equal(labelled(name), false, name);
  }
});

test('a deploy name with no extension is a deployment script: bin/deploy', (t) => {
  assert.deepEqual(scanReview(t, ['bin/deploy', 'deploy', 'prod-deploy']), ['bin/deploy', 'deploy', 'prod-deploy']);
});

test('a deploy name with a configuration extension keeps the label: deploy.json, deploy/deployment.yaml', (t) => {
  assert.deepEqual(scanReview(t, ['deploy.json', 'deploy/deployment.yaml', 'deploy.toml']), ['deploy.json', 'deploy.toml', 'deploy/deployment.yaml']);
});

test('documentation paths and extensions are never deployment scripts', (t) => {
  // Expected: no label. docs/deploying/gunicorn.rst is the 0.8.0 false positive;
  // a script under a documentation directory is documentation too.
  const names = ['docs/deploying/gunicorn.rst', 'docs/howto/deployment/index.txt', 'deploying.md', 'docs/deploy.sh', 'Doc/deploy.py'];
  assert.deepEqual(scanReview(t, names), []);
});

test('compiled-source extensions are never deployment scripts: src/deployment.go, lib/deployer.ts', (t) => {
  // Expected: no label, whatever the name. .ts and .js are left out too, so the
  // rule does not treat TypeScript and JavaScript differently.
  const names = ['src/deployment.go', 'lib/deployer.ts', 'deploy.java', 'deploy.rs', 'deploy.c', 'deploy.cpp', 'scripts/deploy.ts', 'scripts/deploy.js'];
  assert.deepEqual(scanReview(t, names), []);
});

test('a deployment that is not the first word is a workload manifest, not a deployment script', (t) => {
  // Expected: no label. `typha-deployment.yaml` is a Kubernetes Deployment;
  // the same name as the first word (`deployment.yaml`) and a script that ends
  // with deploy (`prod-deploy-all.sh`) keep theirs.
  const names = [
    'cluster/addons/typha-deployment.yaml', 'metrics-server-deployment.yaml', 'app-deployment.json',
    'deployment.yaml', 'deploy/deployment.yml', 'scripts/prod-deploy-all.sh'
  ];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-deploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of names) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'x\n');
  }
  assert.deepEqual(scanRepository(root).review.map((item) => item.path).sort(),
    ['deploy/deployment.yml', 'deployment.yaml', 'scripts/prod-deploy-all.sh']);
});

test('the script class is a fixed list, and each of its extensions labels a deploy name', () => {
  // The full list, as documented in the CHANGELOG.
  assert.deepEqual([...SCRIPT_EXTENSIONS].sort(), [
    'awk', 'bash', 'bat', 'cmd', 'csh', 'fish', 'ksh', 'lua', 'p6', 'pl', 'pl6', 'ps1', 'py', 'raku', 'rb', 'sh', 'tcl', 'tcsh', 'zsh'
  ].sort());
  for (const extension of SCRIPT_EXTENSIONS) {
    assert.equal(isDeploymentScript(`deploy.${extension}`), true, `deploy.${extension}`);
    assert.equal(isDeploymentScript(`deploy.${extension}.bak`), false, `deploy.${extension}.bak is not a script`);
  }
});

test('a name made only of separators (-, -.js, _) is not a deployment script, and does not stop the scan', (t) => {
  // rollup's CLI test samples include files called `-` and `-.js`. The stem of
  // such a name has no words, and 0.10.0 read the first one: the whole scan
  // stopped with a TypeError.
  // Expected: the scan completes and none of them is labelled.
  const names = ['-', '-.js', '-.mjs', '_', 'samples/end-of-options/-', 'samples/end-of-options/_expected/-.js'];
  assert.deepEqual(scanReview(t, names), []);
  for (const name of names) {
    assert.equal(isDeploymentScript(path.basename(name)), false, name);
  }
});
