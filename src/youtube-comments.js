/**
 * Scroll to a YouTube video's comments, read the first batch plus one more with the replies under each, then restore the scroll. Runs in the page.
 * @returns {Promise<{ comments: Array<string>, batches: number }>}
 */
export async function readYouTubeComments () {
  const FIRST_WAIT_MS = 5000;
  const MORE_WAIT_MS = 3000;
  const REPLIES_WAIT_MS = 3000;
  const MAX_REPLY_THREADS = 40;
  const REPLY_SELECTOR = 'ytd-comment-replies-renderer ytd-comment-view-model, ytd-comment-replies-renderer ytd-comment-renderer';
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
  // After a move inside the tab, YouTube shows the message of the video before until it renders the one in the address.
  const isOff = () => {
    const rendered = document.querySelector('ytd-watch-flexy')?.getAttribute('video-id');
    const message = section.querySelector('ytd-message-renderer');

    return rendered === new URLSearchParams(location.search).get('v') && !section.hidden && Boolean(message?.offsetHeight) && !section.querySelector('ytd-continuation-item-renderer');
  };
  const textOf = (thread, selector) => (thread.querySelector(selector)?.innerText ?? '').replace(/\s+/g, ' ').trim();

  const replyCounts = new Map();
  const openReplies = async () => {
    const opened = [...threads()]
      .map((thread) => ({ thread, button: thread.querySelector('ytd-comment-replies-renderer #more-replies') }))
      .filter(({ thread, button }) => button && thread.querySelectorAll(REPLY_SELECTOR).length === 0)
      .slice(0, MAX_REPLY_THREADS);
    for (const { thread, button } of opened) {
      replyCounts.set(thread, button.innerText.replace(/\s+/g, ' ').trim());
      button.click();
    }
    await waitFor(() => opened.every(({ thread }) => thread.querySelectorAll(REPLY_SELECTOR).length > 0), REPLIES_WAIT_MS);
  };

  let batches = 0;
  try {
    section.scrollIntoView({ block: 'start' });
    await waitFor(() => threads().length > 0 || isOff(), FIRST_WAIT_MS);
    if (threads().length > 0) {
      batches = 1;
      const first = threads().length;
      const more = section.querySelector('ytd-continuation-item-renderer');
      if (more) {
        more.scrollIntoView({ block: 'end' });
        window.scrollBy(0, 200);
        batches += await waitFor(() => threads().length > first, MORE_WAIT_MS) ? 1 : 0;
      }
      await openReplies();
    }
  } finally {
    window.scrollTo(scrollX, scrollY);
  }

  const comments = [...threads()].map((thread) => {
    const author = textOf(thread, '#author-text');
    const time = textOf(thread, '#published-time-text');
    const likes = textOf(thread, '#vote-count-middle');
    const replyCount = replyCounts.get(thread) ?? textOf(thread, '#more-replies');
    const meta = [time, likes ? `${likes} likes` : '', replyCount].filter(Boolean).join(', ');
    const replies = [...thread.querySelectorAll(REPLY_SELECTOR)].map((reply) => {
      const replyLikes = textOf(reply, '#vote-count-middle');

      return `↳ ${textOf(reply, '#author-text')}${replyLikes ? ` (${replyLikes} likes)` : ''}: ${textOf(reply, '#content-text')}`;
    });

    return [`${author}${meta ? ` (${meta})` : ''}`, textOf(thread, '#content-text'), ...replies].join('\n');
  }).filter((comment) => comment.trim());

  return { comments, batches };
}
