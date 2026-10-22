import { ok, setup } from '../harness.mjs';

const h = await setup();
try {
  await h.page.evaluate((captions) => {
    window.ytInitialPlayerResponse = {
      videoDetails: { title: 'Video thử', author: 'Kênh thử', shortDescription: 'Mô tả' },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: captions, languageCode: 'vi', kind: '' }] } },
    };
    window.seekedTo = null;
    const player = document.createElement('div');
    player.id = 'movie_player';
    player.seekTo = (seconds) => {
      window.seekedTo = seconds;
    };
    player.playVideo = () => {};
    document.body.append(player);
  }, `${h.mockBase}/captions?v=1`);
  const read = await h.relay('scripting.executeScript', [{ target: { tabId: h.pageTab.id }, world: 'MAIN', func: 'readYouTubeFromPlayer' }]);
  const video = read.value?.[0]?.result ?? {};
  ok('the YouTube reader runs in the page world through the relay and reads the captions', video.transcript?.includes('[0:05] CAP-ALPHA') && video.transcript.includes('[1:15] CAP-BETA') && video.source === 'captions:vi', JSON.stringify(read).slice(0, 200));
  ok('it reads the video details the page world holds', video.title === 'Video thử' && video.channel === 'Kênh thử', JSON.stringify(video).slice(0, 160));
  await h.relay('scripting.executeScript', [{ target: { tabId: h.pageTab.id }, world: 'MAIN', args: [75], func: 'seekPlayer' }]);
  ok('a timestamp seeks the page\'s player through the relay', await h.page.evaluate(() => window.seekedTo) === 75);
  const panel = await h.openOverlay();
  const fromPanel = await panel.evaluate(async (tabId) => {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => 'rogue' });

      return 'ran';
    } catch (error) {
      return error.message;
    }
  }, h.pageTab.id);
  ok('the panel cannot run a function of its own in the page world', /only its own page scripts/.test(fromPanel), fromPanel);
} finally {
  await h.close();
}
