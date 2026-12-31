import { required } from './dom';

const form = required<HTMLFormElement>(document, '.reader-settings');
const reader = required<HTMLElement>(form, '[data-reader]');
const image = required<HTMLImageElement>(reader, '.reader-background');
const storedImage = image.getAttribute('src');
const color = required<HTMLInputElement>(form, '[name=backgroundColor]');
const background = required<HTMLInputElement>(form, '[name=background]');
const remove = form.querySelector<HTMLInputElement>('[name=remove_background]');
const update = () => reader.dispatchEvent(new Event('backgroundchange'));
const changeColor = () => {
  for (const button of form.querySelectorAll<HTMLElement>('[data-color-choice]')) {
    button.setAttribute('aria-pressed', String(button.dataset.colorChoice === color.value));
  }
  reader.dataset.color = color.value;
  if (remove) remove.checked = true;
  background.value = '';
  required(form, 'label:has([name=background]) [data-file-label]').textContent =
    'Upload background image';
  image.hidden = true;
  update();
};
for (const button of form.querySelectorAll<HTMLElement>('[data-color-choice]')) {
  button.addEventListener('click', () => {
    color.value = button.dataset.colorChoice ?? color.value;
    color.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
color.addEventListener('input', changeColor);
remove?.addEventListener('change', () => {
  background.value = '';
  if (storedImage) image.src = storedImage;
  image.hidden = remove.checked;
  update();
});
background.addEventListener('change', () => {
  const file = background.files?.[0];
  if (!file || file.size > 10 * 1024 * 1024) return;
  if (remove) remove.checked = false;
  const loader = new FileReader();
  loader.addEventListener('load', () => {
    if (file !== background.files?.[0]) return;
    image.src = String(loader.result);
    image.hidden = false;
    update();
  });
  loader.readAsDataURL(file);
});
const track = required<HTMLInputElement>(form, '[name=audio]');
const removeTrack = form.querySelector<HTMLInputElement>('[name=remove_audio]');
track.addEventListener('change', () => {
  if (removeTrack) removeTrack.checked = false;
});
removeTrack?.addEventListener('change', () => {
  track.value = '';
  required(form, 'label:has([name=audio]) [data-file-label]').textContent = 'Change audio';
  form.querySelector('audio')?.pause();
});
form.addEventListener('change', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.name === 'pageTurn')
    reader.dataset.effect = e.target.value;
});
form.addEventListener('pdfchange', (e) => {
  reader.dataset.url = (e as CustomEvent<string>).detail;
  reader.dispatchEvent(new Event('documentchange'));
});
const desktop = required(form, '[data-desktop]');
const phone = required(form, '[data-phone]');
const resize = (small: boolean) => {
  reader.classList.toggle('phone', small);
  desktop.setAttribute('aria-pressed', String(!small));
  phone.setAttribute('aria-pressed', String(small));
};
desktop.addEventListener('click', () => resize(false));
phone.addEventListener('click', () => resize(true));
required(form, '[data-choose]').addEventListener('click', () =>
  reader.dispatchEvent(new Event('browsepages')),
);
required(form, '[data-expand]').addEventListener('click', () => {
  if (document.fullscreenEnabled) void reader.requestFullscreen();
  else reader.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
