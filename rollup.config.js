import resolve from '@rollup/plugin-node-resolve';
import typescript from 'rollup-plugin-typescript2';
import { terser } from 'rollup-plugin-terser';

export default {
  input: 'src/restlet.ts',
  output: {
    file: 'dist/restlet.js',
    format: 'amd',
    name: 'restlet',
    amd: { id: 'restlet' },
    sourcemap: true
  },
  plugins: [
    resolve(),
    typescript({ tsconfig: './tsconfig.json' }),
    terser()
  ]
};
