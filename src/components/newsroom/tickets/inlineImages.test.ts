import { describe, expect, it, vi } from 'vitest';
import { uploadImage } from '../imageUpload';
import { InlineImages } from './inlineImages';
import { imageNodes, readRich, separateImages } from './richText';

vi.mock('../imageUpload', () => ({ uploadImage: vi.fn() }));
const file = (content: string) =>
  new File(
    content ? [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), content] : [],
    'private.png',
    { type: 'image/png' },
  );
const document = (content: object[]) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content }] });
const saved = {
  id: 42,
  name: 'private.png',
  url: '',
  kind: 'private-image',
  previewUrl:
    '/api/admin/newsroom/images?id=1&preview=2cb922ecae93d405c9b9631a154ff097e354a411d5444196a182a0ffcbe63071',
};

describe('inline ticket image drafts', () => {
  it('resolves an image after reload only against authorized ticket or comment files', async () => {
    const queue = new InlineImages();
    const nodes = queue.insert([file('abc')], 0);
    const rich = await queue.prepare('', document(nodes));
    expect(rich).not.toMatch(/local-|private|preview|data:/);
    const doc = readRich(rich);
    const ref = imageNodes(doc)[0]?.attrs?.ref;
    expect(ref).toBe('2cb922ecae93d405c9b9631a154ff097');
    expect(separateImages([], doc).inline.get(ref)).toBeUndefined();
    for (const backend of ['drive', 'images']) {
      const attachment = { ...saved, previewUrl: saved.previewUrl.replace('images', backend) };
      expect(separateImages([attachment], doc).inline.get(ref)).toBe(attachment);
      expect(separateImages([attachment], doc).others).toEqual([]);
      expect(separateImages([attachment], null).others).toEqual([attachment]);
    }
  });
  it('omits removed nodes, restores them on undo, and resumes partial uploads', async () => {
    const queue = new InlineImages();
    const files = [file('abc'), file('def')];
    const nodes = queue.insert(files, 0);
    await queue.prepare('', document([]));
    expect(await queue.upload(1, 'comment')).toEqual([]);
    expect(uploadImage).not.toHaveBeenCalled();
    vi.mocked(uploadImage)
      .mockResolvedValueOnce(saved)
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce({ ...saved, id: 43 });
    await queue.prepare('', document(nodes));
    await expect(queue.upload(1, 'comment')).rejects.toThrow('offline');
    await queue.prepare('', document(nodes));
    expect(await queue.upload(1, 'comment')).toEqual([42, 43]);
    expect(vi.mocked(uploadImage).mock.calls.map((call) => call[1])).toEqual([
      files[0],
      files[1],
      files[1],
    ]);
  });
  it('rejects mislabeled files before ticket creation', async () => {
    const queue = new InlineImages();
    const nodes = queue.insert([new File(['not an image'], 'wrong.png', { type: 'image/png' })], 0);
    await expect(queue.prepare('', document(nodes))).rejects.toThrow('Upload a JPG');
  });
  it('enforces file and document limits before adding nodes', () => {
    const queue = new InlineImages();
    expect(() => queue.insert([file('')], 0)).toThrow('10 MB');
    expect(() => queue.insert([file('abc')], 8)).toThrow('eight');
    expect(() => queue.insert([new File(['x'], 'x.svg', { type: 'image/svg+xml' })], 0)).toThrow(
      '10 MB',
    );
  });
});
