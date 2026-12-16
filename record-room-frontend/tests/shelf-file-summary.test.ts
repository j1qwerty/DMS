import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '../src/services/store';
import { filesService } from '../src/services/impl/files';

describe('files.shelfSummary', () => {
  beforeEach(() => store.reset());

  it('summarizes every shelf row even when there are more than 200', async () => {
    const seedFile = store.getState().files[0];
    const shelfId = seedFile.shelfId;
    if (!shelfId) throw new Error('Seed file has no shelf');

    store.update((draft) => {
      draft.files = Array.from({ length: 250 }, (_, index) => ({
        ...seedFile,
        id: `summary-file-${index}`,
        fileBarcode: `SUMMARY-${index}`,
        shelfId,
        position: index + 1,
      }));
    });

    await expect(filesService.shelfSummary(shelfId)).resolves.toEqual({
      total: 250,
      minPosition: 1,
      maxPosition: 250,
    });
  });
});
