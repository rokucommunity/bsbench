import * as net from 'net';
import { EventEmitter } from 'eventemitter3';
import { logger } from './logging';

export class TelnetMonitor {

    public constructor(
        private options: {
            host: string;
            port?: number;
        }
    ) {
        this.options.port ??= 8085;
    }

    private socket: net.Socket;

    private unhandledText = '';

    public async connect() {
        logger.log(`Establishing telnet connection to ${this.options.host}:${this.options.port}`);
        await this.establishConnection(this.options.host, this.options.port);

        logger.log('Waiting for telnet output to settle');
        await this.settle();

        logger.log('Telnet connection established and settled');
        this.socket.on('data', (data) => {
            this.unhandledText += data.toString();
            this.processUnhandledText();
        });
    }

    /**
     * Wait for the telnet output to stop sending new data
     */
    private settle() {
        return new Promise<void>((resolve, reject) => {
            let received = '';
            const done = () => {
                clearTimeout(timeoutHandle);
                clearTimeout(maxWaitHandle);
                this.socket.removeAllListeners();
                if (/Console connection is already in use/i.test(received)) {
                    reject(new Error(`The debug console on ${this.options.host}:${this.options.port} is already in use by another program (another bsbench run, a VS Code debug session, or telnet). Close it and try again.`));
                } else {
                    resolve();
                }
            };
            //if the device has nothing buffered, it never sends data, so don't wait forever
            let timeoutHandle = setTimeout(done, 1500);
            //and an app still running from earlier can print nonstop (a library logging the same error every 200ms
            //did), so stop waiting after a while. Its lines are ignored later anyway: they don't carry this run's id
            const maxWaitHandle = setTimeout(done, 5000);
            this.socket.on('data', (data) => {
                received += data.toString();
                clearTimeout(timeoutHandle);

                //trash this data
                timeoutHandle = setTimeout(done, 400);
            });
        });
    }

    private async establishConnection(host: string, port: number) {
        await new Promise<void>((resolve, reject) => {
            this.socket = net.createConnection(port, host);

            this.socket.on('close', () => {
                this.socket.removeAllListeners();
                reject(new Error('Socket unexpectedly closed'));
            });

            this.socket.on('connect', () => {
                this.socket.removeAllListeners();
                resolve();
            });
        });
    }

    private processUnhandledText() {
        //only emit complete lines (those terminated by \r\n or \n)
        const terminator = /\r?\n/;
        if (!terminator.test(this.unhandledText)) {
            //no complete lines yet, keep buffering
            return;
        }

        //split into lines, keeping the incomplete last chunk in the buffer
        let lines = this.unhandledText.split(/\r?\n/);
        this.unhandledText = lines.pop(); //last element is always the incomplete remainder (may be '')

        this.emitter.emit('lines', { lines: lines });
    }

    private emitter = new EventEmitter();

    public on(event: 'lines', handler: (event: { lines: string[] }) => any): () => void;
    public on(event: string, handler: (...args: any[]) => any): () => void {
        this.emitter.on(event, handler);
        return () => {
            this.emitter.off(event, handler);
        }
    }

    public dispose() {
        this.socket?.removeAllListeners();
        this.socket?.destroy();
    }
}
