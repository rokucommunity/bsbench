import { fork } from 'child_process';
import { ProgramBuilder } from 'brighterscript';
import type { BsBenchOptions } from './Plugin';

/**
 * Build the app in this process. Throws if the build has errors
 */
export async function buildAppInProcess(projectPath: string, bsbenchOptions: BsBenchOptions) {
    const builder = new ProgramBuilder();
    await builder.run({
        project: projectPath,
        bsbenchOptions: bsbenchOptions
    } as any);
    const errors = builder.program.diagnostics.getDiagnostics().filter(x => x.severity === 1);
    if (errors.length > 0) {
        throw new Error(`Build failed with ${errors.length} error(s)`);
    }
}

/**
 * Build the app in a child process. A build peaks at ~1.5GB, and Node keeps that memory after the build is done, so
 * doing it in a process that exits keeps a long benchmark run from holding it for hours.
 */
export function buildAppInChildProcess(projectPath: string, bsbenchOptions: BsBenchOptions) {
    return new Promise<void>((resolve, reject) => {
        const child = fork(__filename, [JSON.stringify({ projectPath: projectPath, bsbenchOptions: bsbenchOptions })], {
            //this file is TypeScript when run through ts-node, and JavaScript when compiled
            execArgv: __filename.endsWith('.ts') ? ['-r', 'ts-node/register'] : [],
            stdio: 'inherit'
        });
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`Build failed (exit code ${code ?? signal})`));
            }
        });
    });
}

if (require.main === module) {
    const { projectPath, bsbenchOptions } = JSON.parse(process.argv[2]);
    buildAppInProcess(projectPath, bsbenchOptions).then(() => {
        process.exit(0);
    }, (error) => {
        console.error(error?.message ?? error);
        process.exit(1);
    });
}
