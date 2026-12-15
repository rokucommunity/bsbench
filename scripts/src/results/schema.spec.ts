import { expect } from 'chai';
import { compareFirmware, CURRENT_RUN_SCHEMA_VERSION, getRunDate, getRunFilePath, parseFirmware, readRun, samplesToUsPerOp, toKey, toRunDate } from './schema';

describe('schema', () => {
    describe('toKey', () => {
        it('kebab-cases names', () => {
            expect(toKey('IsNumber')).to.equal('is-number');
            expect(toKey('AAFunctionAssignment')).to.equal('aa-function-assignment');
            expect(toKey('mVsFieldVsLocal')).to.equal('m-vs-field-vs-local');
            expect(toKey('roUtils.isNumber (lazy m.roUtils)')).to.equal('ro-utils-is-number-lazy-m-ro-utils');
            expect(toKey('does literally nothing')).to.equal('does-literally-nothing');
            expect(toKey('Md5')).to.equal('md5');
        });

        it('is idempotent, so keys can be used as aliases', () => {
            for (const name of ['IsNumber', 'roSGNodeCreation', 'push and join', 'Type().instr']) {
                expect(toKey(toKey(name))).to.equal(toKey(name));
            }
        });

        it('ignores cosmetic renames', () => {
            expect(toKey('Push And Join')).to.equal(toKey('push and join'));
            expect(toKey('push-and-join')).to.equal(toKey('push and join'));
        });
    });

    describe('firmware', () => {
        it('parses and sorts numerically, including build', () => {
            expect(parseFirmware({ version: '16.1.4', build: '1210' })).to.include({ major: 16, minor: 1, patch: 4, build: 1210, full: '16.1.4.1210' });
            const list = [
                { version: '15.0.4', build: '9' },
                { version: '16.1.4', build: '1210' },
                { version: '16.1.4', build: '999' },
                { version: '16.10.0', build: '1' },
                { version: '16.2.0', build: '1' }
            ];
            expect(list.sort(compareFirmware).map(x => parseFirmware(x).full)).to.eql([
                '15.0.4.9', '16.1.4.999', '16.1.4.1210', '16.2.0.1', '16.10.0.1'
            ]);
        });
    });

    it('computes µs/op as the mean of per-sample values', () => {
        expect(samplesToUsPerOp([{ iterations: 100, elapsedMicroseconds: 50 }, { iterations: 100, elapsedMicroseconds: 70 }])).to.equal(0.6);
        expect(samplesToUsPerOp([])).to.equal(0);
    });

    it('builds run file paths by date and device', () => {
        expect(getRunFilePath({ startedAt: '2026-12-03T07:00:00.000Z', device: { key: '4850X', modelNumber: '4850X' }, runId: 'abcdef12-3456' })).to.equal('runs/2026/12/03/4850x_abcdef12.json');
        //filed under its run date, not the day it started (a re-run days later sits with its batch)
        expect(getRunFilePath({ date: '2026-12-01', startedAt: '2026-12-03T07:00:00.000Z', device: { key: '4850X', modelNumber: '4850X' }, runId: 'abcdef12-3456' })).to.equal('runs/2026/12/01/4850x_abcdef12.json');
    });

    it('dates runs in US Eastern, falling back to startedAt', () => {
        //10:12pm Eastern on the 14th, though it's already the 15th in UTC
        expect(toRunDate('2026-12-15T03:12:50Z')).to.equal('2026-12-14');
        expect(toRunDate('2026-07-15T04:30:00Z')).to.equal('2026-07-15');
        expect(getRunDate({ startedAt: '2026-12-15T03:12:50Z' })).to.equal('2026-12-14');
        expect(getRunDate({ date: '2026-12-10', startedAt: '2026-12-15T03:12:50Z' })).to.equal('2026-12-10');
    });

    describe('reading', () => {
        it('refuses files in any format but the current one instead of misreading them', () => {
            expect(() => readRun({ kind: 'bsbench-run', schemaVersion: CURRENT_RUN_SCHEMA_VERSION + 1 })).to.throw(/migrate the file/);
            expect(() => readRun({ kind: 'bsbench-run', schemaVersion: CURRENT_RUN_SCHEMA_VERSION - 1 })).to.throw(/migrate the file/);
        });

        it('refuses files that are not runs', () => {
            expect(() => readRun({ hello: 'world' })).to.throw(/Not a bsbench run/);
        });
    });
});
