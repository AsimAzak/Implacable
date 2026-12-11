import characterData from '../../data.json' with { type: 'json' };

const defaultSkin = 'Default Skin';

function getDefaultSkinQuote(event) {
  const quote = characterData.quotes.find(
    (entry) =>
      entry.server === 'English Server' &&
      entry.skin === defaultSkin &&
      entry.event === event,
  );

  if (!quote) {
    throw new Error(`Missing Implacable dialogue for "${event}".`);
  }

  return quote.text;
}

function getImagePath(filename) {
  const existsInManifest = characterData.images.some(
    (image) => image.split('/').pop() === filename,
  );

  if (!existsInManifest) {
    throw new Error(`Missing Implacable image reference "${filename}".`);
  }

  return `/assets/implacable/images/${filename}`;
}

const defaultBanner = '/assets/implacable/images/ImplacableShipyardIcon.png';

export const implacable = {
  name: characterData.ship_name,
  title: 'Your personal assistant',
  greetings: {
    morning: 'Good morning, Commander.',
    afternoon: 'Good afternoon, Commander.',
    evening: 'Good evening, Commander.',
  },
  dialogue: {
    login: getDefaultSkinQuote('Login'),
    welcome: getDefaultSkinQuote('Secretary (Idle) 1'),
    task: getDefaultSkinQuote('Task'),
    chatUnavailable:
      'Conversation will be available when Shipfu connects its private AI service.',
  },
  imageReferences: {
    portrait: defaultBanner,
    default: defaultBanner,
  },
  skins: [
    {
      id: 'default',
      label: 'Default',
      banner: defaultBanner,
      layout: 'portrait',
    },
    {
      id: 'school',
      label: 'School',
      banner: getImagePath('ImplacableSchoolBanner.png'),
      layout: 'banner',
    },
    {
      id: 'spring',
      label: 'Spring',
      banner: getImagePath('ImplacableSpringBanner.png'),
      layout: 'banner',
    },
  ],
};
