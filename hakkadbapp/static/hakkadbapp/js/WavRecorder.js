/* WavRecorder -- enregistrer le micro depuis la page « À enregistrer » (bêta).
 *
 * Un vrai WAV : PCM 16 bits, mono, à la fréquence de la carte son (48 kHz en
 * général), sans les traitements de la voix que le navigateur applique par
 * défaut (anti-écho, réduction de bruit, gain automatique), qui abîment un
 * enregistrement de lexique. Le flux du micro reste ouvert pendant toute la
 * séance (pas de nouvelle autorisation ni de délai à chaque mot) ; start() et
 * stop() ne font que garder ou non ce qui arrive.
 *
 *   const rec = new WavRecorder({ onLevel: (peak) => … });
 *   await rec.open(deviceId);          // après un geste (clic) : autorisation du micro
 *   rec.start(); … const { blob, seconds, peak } = rec.stop();
 *   rec.close();
 *
 * Statiques sans navigateur (testées) : encodeWav(), zip(), crc32().
 */
class WavRecorder {
    constructor({ onLevel = null } = {}) {
        this.onLevel = onLevel;
        this.stream = null;
        this.context = null;
        this.chunks = [];
        this.recording = false;
        this.peak = 0;
    }

    static supported() {
        return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
            && typeof (globalThis.AudioContext || globalThis.webkitAudioContext) === 'function';
    }

    /** Les micros branchés (leurs noms n'apparaissent qu'après l'autorisation). */
    static async devices() {
        const all = await navigator.mediaDevices.enumerateDevices();
        return all.filter((d) => d.kind === 'audioinput');
    }

    static constraints(deviceId) {
        return {
            audio: {
                ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
                channelCount: 1,
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
            },
        };
    }

    /** Ouvre le micro (deviceId vide : celui par défaut, un micro externe
     *  branché sur Android en général). */
    async open(deviceId = '') {
        this.close();
        this.stream = await navigator.mediaDevices.getUserMedia(WavRecorder.constraints(deviceId));
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        this.context = new Context();
        if (this.context.state === 'suspended') await this.context.resume();
        const source = this.context.createMediaStreamSource(this.stream);
        const mute = this.context.createGain();      // le graphe doit aboutir à la sortie pour tourner
        mute.gain.value = 0;
        mute.connect(this.context.destination);
        const take = (samples) => this.take(samples);
        if (this.context.audioWorklet && typeof AudioWorkletNode === 'function') {
            const code = `class WavTap extends AudioWorkletProcessor {
                process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
            }
            registerProcessor('wav-tap', WavTap);`;
            const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
            try {
                await this.context.audioWorklet.addModule(url);
            } finally {
                URL.revokeObjectURL(url);
            }
            this.node = new AudioWorkletNode(this.context, 'wav-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
            this.node.port.onmessage = (e) => take(e.data);
        } else {
            this.node = this.context.createScriptProcessor(4096, 1, 1);
            this.node.onaudioprocess = (e) => take(e.inputBuffer.getChannelData(0).slice(0));
        }
        source.connect(this.node);
        this.node.connect(mute);
        return this;
    }

    /** Le nom du micro en service (« USB Audio Device »…). */
    get label() {
        return this.stream?.getAudioTracks()[0]?.label || '';
    }

    get sampleRate() {
        return this.context?.sampleRate || 48000;
    }

    take(samples) {
        let peak = 0;
        for (let i = 0; i < samples.length; i++) {
            const a = Math.abs(samples[i]);
            if (a > peak) peak = a;
        }
        if (this.recording) {
            this.chunks.push(samples);
            this.length += samples.length;
            if (peak > this.peak) this.peak = peak;
        }
        if (this.onLevel) this.onLevel(peak);
    }

    /** Secondes enregistrées depuis start(). */
    get elapsed() {
        return (this.length || 0) / this.sampleRate;
    }

    start() {
        this.chunks = [];
        this.length = 0;
        this.peak = 0;
        this.recording = true;
    }

    /** { blob (audio/wav), seconds, peak (0..1) }. */
    stop() {
        this.recording = false;
        const length = this.chunks.reduce((n, c) => n + c.length, 0);
        const buffer = WavRecorder.encodeWav(this.chunks, this.sampleRate);
        this.chunks = [];
        return { blob: new Blob([buffer], { type: 'audio/wav' }), seconds: length / this.sampleRate, peak: this.peak };
    }

    close() {
        this.recording = false;
        this.stream?.getTracks().forEach((t) => t.stop());
        if (this.context && this.context.state !== 'closed') this.context.close();
        this.stream = null;
        this.context = null;
        this.node = null;
    }

    /** Des morceaux Float32 (-1..1) -> un fichier WAV PCM 16 bits mono (ArrayBuffer). */
    static encodeWav(chunks, sampleRate) {
        const length = chunks.reduce((n, c) => n + c.length, 0);
        const buffer = new ArrayBuffer(44 + length * 2);
        const view = new DataView(buffer);
        const text = (offset, s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); };
        text(0, 'RIFF');
        view.setUint32(4, 36 + length * 2, true);
        text(8, 'WAVE');
        text(12, 'fmt ');
        view.setUint32(16, 16, true);          // taille du bloc fmt
        view.setUint16(20, 1, true);           // PCM
        view.setUint16(22, 1, true);           // mono
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        text(36, 'data');
        view.setUint32(40, length * 2, true);
        let offset = 44;
        for (const chunk of chunks) {
            for (let i = 0; i < chunk.length; i++) {
                const s = Math.max(-1, Math.min(1, chunk[i]));
                view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
                offset += 2;
            }
        }
        return buffer;
    }

    /** L'en-tête d'un .wav (les premiers Ko suffisent) : { channels,
     *  sampleRate, bits, seconds } ou null si ce n'en est pas un. La durée
     *  vient de la taille du bloc « data » ; dataSize : la taille du fichier
     *  quand l'en-tête l'ignore (0 ou 0xFFFFFFFF, enregistrement en flux). */
    static wavInfo(buffer, fileSize = 0) {
        const view = new DataView(buffer);
        const text = (o) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));
        if (buffer.byteLength < 12 || text(0) !== 'RIFF' || text(8) !== 'WAVE') return null;
        let offset = 12, fmt = null;
        while (offset + 8 <= buffer.byteLength) {
            const id = text(offset), size = view.getUint32(offset + 4, true);
            if (id === 'fmt ' && offset + 24 <= buffer.byteLength) {
                fmt = { channels: view.getUint16(offset + 10, true), sampleRate: view.getUint32(offset + 12, true),
                        byteRate: view.getUint32(offset + 16, true), bits: view.getUint16(offset + 22, true) };
            }
            if (id === 'data' && fmt) {
                const data = size && size !== 0xFFFFFFFF ? size : Math.max(0, fileSize - offset - 8);
                return { channels: fmt.channels, sampleRate: fmt.sampleRate, bits: fmt.bits, seconds: fmt.byteRate ? data / fmt.byteRate : 0 };
            }
            offset += 8 + size + (size % 2);
        }
        return null;
    }

    static crc32(bytes) {
        if (!WavRecorder.CRC_TABLE) {
            WavRecorder.CRC_TABLE = new Uint32Array(256).map((_, n) => {
                let c = n;
                for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
                return c >>> 0;
            });
        }
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) crc = WavRecorder.CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    /** [{name, data: Uint8Array}] -> une archive .zip (sans compression : le
     *  WAV se compresse mal), noms en UTF-8 (les expressions en caractères). */
    static zip(files, date = new Date()) {
        const utf8 = new TextEncoder();
        const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
        const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
        const parts = [], central = [];
        let offset = 0;
        for (const file of files) {
            const name = utf8.encode(file.name), data = file.data, crc = WavRecorder.crc32(data);
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034B50, true);
            local.setUint16(4, 20, true);
            local.setUint16(6, 0x0800, true);  // noms en UTF-8
            local.setUint16(8, 0, true);       // stocké
            local.setUint16(10, time, true);
            local.setUint16(12, day, true);
            local.setUint32(14, crc, true);
            local.setUint32(18, data.length, true);
            local.setUint32(22, data.length, true);
            local.setUint16(26, name.length, true);
            local.setUint16(28, 0, true);
            parts.push(new Uint8Array(local.buffer), name, data);
            const entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014B50, true);
            entry.setUint16(4, 20, true);
            entry.setUint16(6, 20, true);
            entry.setUint16(8, 0x0800, true);
            entry.setUint16(10, 0, true);
            entry.setUint16(12, time, true);
            entry.setUint16(14, day, true);
            entry.setUint32(16, crc, true);
            entry.setUint32(20, data.length, true);
            entry.setUint32(24, data.length, true);
            entry.setUint16(28, name.length, true);
            entry.setUint32(42, offset, true);
            central.push(new Uint8Array(entry.buffer), name);
            offset += 30 + name.length + data.length;
        }
        const centralSize = central.reduce((n, p) => n + p.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054B50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, centralSize, true);
        end.setUint32(16, offset, true);
        const all = [...parts, ...central, new Uint8Array(end.buffer)];
        const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of all) { out.set(p, at); at += p.length; }
        return out;
    }
}
