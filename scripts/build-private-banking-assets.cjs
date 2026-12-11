'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.join(__dirname, '..');
const output = path.join(root, '.private-banking-assets');

async function build() {
  if (process.argv.includes('--if-private') && process.env.FLOWPAY_FULL_GUEST_STAGING !== 'true') return;
  const postcss = require('postcss');
  const tailwind = require('tailwindcss');
  const result = await postcss(tailwind({
    content: [path.join(root, 'guest-demo.html'), path.join(__dirname, 'private-banking.js')]
      .map(file => file.split(path.sep).join('/')),
    darkMode: 'class',
    theme: {extend: {colors: {brand: {
      50: '#eef2ff', 100: '#e0e7ff', 500: '#6366f1', 600: '#4f46e5', 700: '#4338ca', 900: '#312e81'
    }}}}
  })).process('@tailwind base;\n@tailwind components;\n@tailwind utilities;', {from: undefined});

  await Promise.all(['css', 'webfonts', 'licenses'].map(dir => fs.mkdir(path.join(output, dir), {recursive: true})));
  const modules = path.join(root, 'node_modules');
  const icons = path.join(modules, '@fortawesome', 'fontawesome-free');
  const charts = path.join(modules, 'chart.js');
  const supabase = path.join(modules, '@supabase', 'supabase-js');
  const fonts = await fs.readdir(path.join(icons, 'webfonts'));
  await Promise.all([
    fs.writeFile(path.join(output, 'css', 'tailwind.css'), result.css),
    fs.copyFile(path.join(icons, 'css', 'all.min.css'), path.join(output, 'css', 'icons.css')),
    fs.copyFile(path.join(charts, 'dist', 'chart.umd.min.js'), path.join(output, 'chart.js')),
    fs.copyFile(path.join(supabase, 'dist', 'umd', 'supabase.js'), path.join(output, 'supabase.js')),
    fs.copyFile(path.join(icons, 'LICENSE.txt'), path.join(output, 'licenses', 'fontawesome.txt')),
    fs.copyFile(path.join(charts, 'LICENSE.md'), path.join(output, 'licenses', 'chartjs.txt')),
    fs.copyFile(path.join(supabase, 'LICENSE'), path.join(output, 'licenses', 'supabase.txt')),
    fs.copyFile(path.join(modules, 'tailwindcss', 'LICENSE'), path.join(output, 'licenses', 'tailwindcss.txt')),
    ...fonts.map(file => fs.copyFile(path.join(icons, 'webfonts', file), path.join(output, 'webfonts', file)))
  ]);
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
