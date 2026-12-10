import meadow from '../app/clients/web/tailwind.config';
export default {
  ...meadow,
  content: ['./index.html', './src/**/*.{ts,tsx}', '../app/clients/web/src/**/*.{ts,tsx}', '../app/clients/web/shared_components/src/**/*.{ts,tsx}'],
};
