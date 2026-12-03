import { defineConfig } from 'eslint/config';
import base from '@nagiyu/eslint-config/base';
import next from '@nagiyu/eslint-config-next';
import noRestrictedMui from '@nagiyu/ui/eslint';

export default defineConfig([...base, ...next, noRestrictedMui]);
