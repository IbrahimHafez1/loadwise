import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTemplateFile } from './check-template-file.js';

const captions = 'a11y-video-captions-review';
const autoplay = 'a11y-media-autoplay';

test('static videos with a source and controls get only a contextual caption review', () => {
  const source = '<main>\n  <video controls src="announcement.mp4"></video>\n</main>';
  const [review] = checkTemplateFile('page.html', source);
  assert.deepEqual([review.ruleId, review.line, review.column], [captions, 2, 3]);
  assert.match(review.contextualReason ?? '', /silent|speech/);
  for (const control of [
    '<video controls src="talk.mp4"><track kind="captions" src="en.vtt"></video>',
    '<video controls src="talk.mp4"><track :kind="role"></video>',
    '<video controls src="talk.mp4"><track kind="subtitles" src="en.vtt"></video>',
    '<video controls src="talk.mp4"><media-caption></media-caption></video>',
    '<video controls src="{{ media }}"></video>',
    '<video controls><source src="talk.mp4"></video>',
    '<video src="talk.mp4"></video>',
    '<video controls muted src="talk.mp4"></video>',
    '<div style="display:none"><video controls src="talk.mp4"></video></div>',
    '<video controls src="talk.mp4"></video><script src="tracks.js"></script>',
  ])
    assert.deepEqual(
      checkTemplateFile('page.html', control).filter(({ ruleId }) => ruleId === captions),
      [],
      control,
    );
  assert.deepEqual(checkTemplateFile('app.component.html', source), []);
});

test('controlled autoplay stays quiet with manual, muted or uncertain playback', () => {
  for (const source of [
    '<audio controls src="manual.ogg"></audio>',
    '<audio controls src="sound.ogg" autoplay muted></audio>',
    '<audio controls src="sound.ogg" autoplay onplay="update()"></audio>',
    '<audio controls src="sound.ogg" autoplay autoplay></audio>',
    '<audio controls src="sound.ogg" autoplay></audio><script src="player.js"></script>',
    '<div inert><audio controls src="sound.ogg" autoplay></audio></div>',
  ])
    assert.deepEqual(
      checkTemplateFile('page.html', source).filter(({ ruleId }) => ruleId === autoplay),
      [],
      source,
    );

  const hidden = checkTemplateFile('page.html', '<audio controls src="sound.ogg" autoplay aria-hidden="true"></audio>');
  assert.deepEqual(
    hidden.map(({ ruleId, contextualReason }) => [ruleId, contextualReason]),
    [[autoplay, undefined]],
  );

  const audible = checkTemplateFile('page.html', '<audio src="sound.ogg" autoplay></audio>');
  assert.deepEqual(
    audible.map(({ ruleId, line, column }) => [ruleId, line, column]),
    [[autoplay, 1, 1]],
  );
  assert.equal(audible[0].contextualReason, undefined);
});
