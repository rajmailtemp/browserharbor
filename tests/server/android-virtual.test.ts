import { describe } from 'node:test';
import { androidSuite, SKIP } from '../androidSuite.ts';

void describe('virtual phone', { skip: SKIP }, () => androidSuite((id) => id === 'virtual-phone'));
