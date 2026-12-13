import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPublicListingUrl,
  extractListingPrice,
  parsePriceValue,
} from './listing-price.js';

test('parsePriceValue handles Swiss, EU and plain formats', () => {
  assert.equal(parsePriceValue(1250), 1250);
  assert.equal(parsePriceValue("1'250.–"), 1250);
  assert.equal(parsePriceValue('CHF 1 250.50'), 1250.5);
  assert.equal(parsePriceValue('1.250,00'), 1250);
  assert.equal(parsePriceValue('1,250.00'), 1250);
  assert.equal(parsePriceValue('12,50'), 12.5);
  assert.equal(parsePriceValue('gratis'), null);
  assert.equal(parsePriceValue(''), null);
  assert.equal(parsePriceValue(null), null);
});

test('extractListingPrice reads JSON-LD Product offers', () => {
  const html = `
    <html><head>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Product","name":"Bike",
         "offers":{"@type":"Offer","price":"1'250.–","priceCurrency":"CHF"}}
      </script>
    </head><body></body></html>`;
  assert.deepEqual(extractListingPrice(html), { price: 1250, currency: 'CHF' });
});

test('extractListingPrice reads JSON-LD @graph arrays', () => {
  const html = `
    <script type="application/ld+json">
      {"@graph":[
        {"@type":"BreadcrumbList"},
        {"@type":"Product","offers":[{"@type":"Offer","lowPrice":80,"priceCurrency":"EUR"}]}
      ]}
    </script>`;
  assert.deepEqual(extractListingPrice(html), { price: 80, currency: 'EUR' });
});

test('extractListingPrice falls back to OpenGraph price meta tags', () => {
  const html = `
    <meta property="og:price:amount" content="42.50">
    <meta property="og:price:currency" content="CHF">`;
  assert.deepEqual(extractListingPrice(html), { price: 42.5, currency: 'CHF' });
});

test('extractListingPrice reads itemprop price microdata', () => {
  const html = `
    <meta itemprop="priceCurrency" content="CHF">
    <span itemprop="price" content="99.00">CHF 99.00</span>`;
  assert.deepEqual(extractListingPrice(html), { price: 99, currency: 'CHF' });
});

test('extractListingPrice returns null when no price is present', () => {
  assert.equal(extractListingPrice('<html><body>No price here</body></html>'), null);
  assert.equal(extractListingPrice(''), null);
});

test('assertPublicListingUrl rejects non-public targets', async () => {
  await assert.rejects(() => assertPublicListingUrl('http://127.0.0.1/listing'));
  await assert.rejects(() => assertPublicListingUrl('http://10.0.0.5/listing'));
  await assert.rejects(() => assertPublicListingUrl('http://localhost/listing'));
  await assert.rejects(() => assertPublicListingUrl('file:///etc/passwd'));
  await assert.rejects(() => assertPublicListingUrl('http://169.254.169.254/latest/meta-data'));
  await assert.rejects(() => assertPublicListingUrl('http://[::1]/listing'));
  await assert.rejects(() => assertPublicListingUrl('http://[::ffff:127.0.0.1]/listing'));
  await assert.rejects(() => assertPublicListingUrl('http://[fc00::1]/listing'));

  const ok = await assertPublicListingUrl('https://93.184.216.34/listing');
  assert.equal(ok.hostname, '93.184.216.34');
});
