import { fireEvent, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { IconButton } from './IconButton';

test('無効なボタンはクリックされず、有効にすると操作できる', () => {
  const onClick = vi.fn();
  const { getByRole, rerender, unmount } = render(
    <IconButton aria-label="次の曲" disabled onClick={onClick} />,
  );
  const button = getByRole('button', { name: '次の曲' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(onClick).not.toHaveBeenCalled();

  rerender(<IconButton aria-label="次の曲" disabled={false} onClick={onClick} />);
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
  unmount();
});
