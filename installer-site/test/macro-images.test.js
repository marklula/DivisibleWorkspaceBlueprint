import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inflateSync } from 'node:zlib';

function checksum(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

test('all eight panel icons export complete 256 by 256 RGBA PNGs', async () => {
  const source = readFileSync(new URL('../../macros/DWS_Images.js', import.meta.url), 'utf8');
  const { default: icons } = await import('data:text/javascript,' + encodeURIComponent(source));
  assert.deepEqual(Object.keys(icons).sort(), [
    'ADVANCED_ICON', 'AUDIENCE_DISABLED', 'AUDIENCE_ENABLED', 'AUTOMATION_DISABLED',
    'AUTOMATION_ENABLED', 'CONTROLS_ICON', 'WIRELESS_DISABLED', 'WIRELESS_ENABLED',
  ]);
  for (const [name, encoded] of Object.entries(icons)) {
    const png = Buffer.from(encoded, 'base64');
    assert.equal(png.toString('base64'), encoded, name);
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a', name);
    assert.equal(png.toString('ascii', 12, 16), 'IHDR', name);
    assert.equal(png.toString('hex', 16, 29), '00000100000001000806000000', name);
    const data = [];
    let offset = 8;
    let type;
    while (offset < png.length) {
      const size = png.readUInt32BE(offset);
      type = png.toString('ascii', offset + 4, offset + 8);
      const end = offset + 8 + size;
      assert.ok(end + 4 <= png.length, name);
      assert.equal(checksum(png.subarray(offset + 4, end)), png.readUInt32BE(end), name + ' ' + type);
      if (type === 'IDAT') data.push(png.subarray(offset + 8, end));
      offset = end + 4;
      if (type === 'IEND') break;
    }
    assert.equal(type, 'IEND', name);
    assert.equal(offset, png.length, name);
    const rowSize = 1 + 256 * 4;
    const pixels = inflateSync(Buffer.concat(data), { maxOutputLength: 256 * rowSize });
    assert.equal(pixels.length, 256 * rowSize, name);
    for (let row = 0; row < 256; row++) assert.ok(pixels[row * rowSize] <= 4, name);
  }
});
