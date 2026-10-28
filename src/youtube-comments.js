/**
 * Scroll to a YouTube video's comments, read the first batch plus one more, then restore the scroll. Runs in the page.
 * @returns {Promise<{ comments: Array<string>, batches: number }>}
 */
export async function readYouTubeComments () {
  const FIRST_WAIT_MS = 5000;
  const MORE_WAIT_MS = 3000;
  const section = document.querySelector('ytd-comments#comments') ?? document.querySelector('#comments');
  if (!section) {
    return { comments: [], batches: 0 };
  }
  const { scrollX, scrollY } = window;
  const threads = () => document.querySelectorAll('ytd-comment-thread-renderer');
  const waitFor = async (isDone, timeoutMs) => {
    const end = performance.now() + timeoutMs;
    while (performance.now() < end && !isDone()) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    return isDone();
  };
  const textOf = (thread, selector) => (thread.querySelector(selector)?.innerText ?? '').replace(/\s+/g, ' ').trim();

  let batches = 0;
  try {
    section.scrollIntoView({ block: 'start' });
    if (await waitFor(() => threads().length > 0, FIRST_WAIT_MS)) {
      batches = 1;
      const first = threads().length;
      const more = section.querySelector('ytd-continuation-item-renderer');
      if (more) {
        more.scrollIntoView({ block: 'end' });
        window.scrollBy(0, 200);
        batches += await waitFor(() => threads().length > first, MORE_WAIT_MS) ? 1 : 0;
      }
    }
  } finally {
    window.scrollTo(scrollX, scrollY);
  }

  const comments = [...threads()].map((thread) => {
    const author = textOf(thread, '#author-text');
    const time = textOf(thread, '#published-time-text');
    const likes = textOf(thread, '#vote-count-middle');
    const replies = textOf(thread, '#more-replies');
    const meta = [time, likes ? `${likes} likes` : '', replies].filter(Boolean).join(', ');

    return `${author}${meta ? ` (${meta})` : ''}\n${textOf(thread, '#content-text')}`;
  }).filter((comment) => comment.trim());

  return { comments, batches };
}
