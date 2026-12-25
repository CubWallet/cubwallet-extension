const path = require('path');
const { spawnSync } = require('child_process');
const CopyPlugin = require('copy-webpack-plugin');
const { DefinePlugin } = require('webpack');
const LavaMoatPlugin = require('@lavamoat/webpack');

const SMOKE = process.env.SMOKE === '1';
const LAVAMOAT = process.env.LAVAMOAT !== '0';
const outDir = path.resolve(__dirname, SMOKE ? 'dist-smoke' : 'dist');

function buildManageExtension() {
  return {
    apply(compiler) {
      compiler.hooks.afterEmit.tapPromise('BuildManageExtension', async () => {
        const r = spawnSync(process.execPath, [path.resolve(__dirname, 'scripts/build-manage-extension.mjs'), outDir], {
          cwd: __dirname,
          stdio: 'inherit',
        });
        if (r.status) throw new Error('扩展本地管理页构建失败');
      });
    },
  };
}

const common = (argv) => ({
  mode: argv.mode || 'production',
  devtool: false,
  resolve: { extensions: ['.ts', '.tsx', '.js'] },
  module: {
    rules: [{ test: /\.tsx?$/, loader: 'esbuild-loader', options: { target: 'es2022', jsx: 'automatic' } }],
  },
  // MV3: no code splitting, no eval, no remote code
  optimization: { splitChunks: false, runtimeChunk: false },
  performance: { hints: false },
});

module.exports = (env, argv) => [
  // Privileged extension contexts: SES lockdown + LavaMoat per-package compartments.
  {
    ...common(argv),
    name: 'extension',
    entry: {
      background: './src/background/index.ts',
      popup: './src/ui/popup.tsx',
      approval: './src/ui/approval.tsx',
    },
    output: { path: outDir, filename: '[name].js', clean: true },
    plugins: [
      new DefinePlugin({ __SMOKE__: JSON.stringify(SMOKE), __LAVAMOAT__: JSON.stringify(LAVAMOAT) }),
      new CopyPlugin({ patterns: [{ from: 'static', to: '.', globOptions: { ignore: ['**/brand/**'] } }, { from: 'assets/logos/*.png', to: 'whitelist/logos/[name][ext]' }] }),
      ...(LAVAMOAT
        ? [
            new LavaMoatPlugin({
              generatePolicy: process.env.LAVAMOAT_GENERATE === '1',
              policyLocation: path.resolve(__dirname, 'lavamoat/webpack'),
              inlineLockdown: /^(background|popup|approval)\.js$/,
              readableResourceIds: true,
              // reporting: SES still REMOVES every intrinsic it doesn't know (e.g. new Iterator helpers in
              // recent Chrome) — 'none' only stops it from printing a console warning for each one.
              // Smoke builds keep the warnings visible.
              lockdown: { errorTaming: 'unsafe', consoleTaming: 'unsafe', overrideTaming: 'severe', stackFiltering: 'verbose', domainTaming: 'unsafe', reporting: SMOKE ? 'console' : 'none' },
            }),
          ]
        : []),
    ],
  },
  // Page-context scripts: must NOT lock down the web page's realm.
  {
    ...common(argv),
    name: 'content',
    entry: { contentscript: './src/content/contentscript.ts', inpage: './src/content/inpage.ts' },
    output: { path: outDir, filename: '[name].js', clean: false },
    dependencies: ['extension'],
    plugins: [buildManageExtension()],
  },
];
