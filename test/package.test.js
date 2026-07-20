import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const entrySource = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');

test('manifest exposes an installable, auto-updating SillyTavern 1.13.4+ extension', () => {
    assert.equal(manifest.js, 'index.js');
    assert.equal(manifest.css, 'style.css');
    assert.equal(manifest.version, packageJson.version);
    assert.equal(manifest.version, '1.4.0');
    assert.equal(manifest.minimum_client_version, '1.13.4');
    assert.equal(manifest.auto_update, true);
    assert.equal(manifest.homePage, 'https://github.com/syxupu/ST-Auto-Regenerate-524');
});

test('browser entry has no jQuery dependency', () => {
    assert.doesNotMatch(entrySource, /\bjQuery\b|\$\s*\(/);
});
