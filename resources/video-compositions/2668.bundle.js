"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[2668],{

/***/ 5019
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   N: () => (/* binding */ AC3_SAMPLE_RATES),
/* harmony export */   P: () => (/* binding */ EAC3_REDUCED_SAMPLE_RATES)
/* harmony export */ });
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** Sample rates indexed by fscod (Table 4.1) */
const AC3_SAMPLE_RATES = [48000, 44100, 32000];
/** E-AC-3 reduced sample rates for fscod2 per ATSC A/52:2018 */
const EAC3_REDUCED_SAMPLE_RATES = [24000, 22050, 16000];


/***/ },

/***/ 8136
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   _: () => (/* binding */ Bitstream)
/* harmony export */ });
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
class Bitstream {
    constructor(bytes) {
        this.bytes = bytes;
        /** Current offset in bits. */
        this.pos = 0;
    }
    seekToByte(byteOffset) {
        this.pos = 8 * byteOffset;
    }
    readBit() {
        const byteIndex = Math.floor(this.pos / 8);
        const byte = this.bytes[byteIndex] ?? 0;
        const bitIndex = 0b111 - (this.pos & 0b111);
        const bit = (byte & (1 << bitIndex)) >> bitIndex;
        this.pos++;
        return bit;
    }
    readBits(n) {
        if (n === 1) {
            return this.readBit();
        }
        let result = 0;
        // Arithmetic instead of bit shifts, since those would overflow for values of 32 bits and wider
        for (let i = 0; i < n; i++) {
            result = 2 * result + this.readBit();
        }
        return result;
    }
    writeBits(n, value) {
        const end = this.pos + n;
        for (let i = this.pos; i < end; i++) {
            const byteIndex = Math.floor(i / 8);
            let byte = this.bytes[byteIndex];
            const bitIndex = 0b111 - (i & 0b111);
            const bit = Math.floor(value / 2 ** (end - i - 1)) & 1;
            byte &= ~(1 << bitIndex);
            byte |= bit << bitIndex;
            this.bytes[byteIndex] = byte;
        }
        this.pos = end;
    }
    copyBits(n, other) {
        let i = 0;
        for (i; i < n - 7; i += 8) {
            this.writeBits(8, other.readBits(8));
        }
        const leftover = n - i;
        if (leftover > 0) {
            this.writeBits(leftover, other.readBits(leftover));
        }
    }
    readAlignedByte() {
        if (this.pos % 8 !== 0) {
            throw new Error('Bitstream is not byte-aligned.');
        }
        const byteIndex = this.pos / 8;
        const byte = this.bytes[byteIndex] ?? 0;
        this.pos += 8;
        return byte;
    }
    skipBits(n) {
        this.pos += n;
    }
    getBitsLeft() {
        return this.bytes.length * 8 - this.pos;
    }
    clone() {
        const clone = new Bitstream(this.bytes);
        clone.pos = this.pos;
        return clone;
    }
}


/***/ },

/***/ 116
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   sl: () => (/* binding */ TRUEHD_MAJOR_SYNC_WORD)
/* harmony export */ });
/* unused harmony exports TRUEHD_SAMPLE_RATES, TRUEHD_CHANNEL_COUNTS */
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
const TRUEHD_MAJOR_SYNC_WORD = 0xf8726fba;
const TRUEHD_SAMPLE_RATES = (/* unused pure expression or super */ null && ([44100, 48000, 88200, 96000, 176400, 192000])); // Accepted by FFmpeg's encoder
const TRUEHD_CHANNEL_COUNTS = (/* unused pure expression or super */ null && ([1, 2, 3, 4, 5, 6])); // FFmpeg's encoder has a layout for these


/***/ },

/***/ 2900
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   H: () => (/* binding */ AdtsDemuxer),
/* harmony export */   s: () => (/* binding */ SAMPLES_PER_AAC_FRAME)
/* harmony export */ });
/* harmony import */ var _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(6713);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4020);
/* harmony import */ var _id3_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(3794);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(5098);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(5305);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(2641);
/* harmony import */ var _adts_reader_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(8185);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */









const SAMPLES_PER_AAC_FRAME = 1024;
class AdtsDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_1__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.metadataPromise = null;
        this.firstFrameHeader = null;
        this.numberOfChannels = null;
        this.loadedSamples = [];
        this.metadataTags = null;
        this.trackBackings = [];
        this.readingMutex = new _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .AsyncMutex */ .aD();
        this.lastSampleLoaded = false;
        this.lastLoadedPos = 0;
        this.nextTimestampInSamples = 0;
        this.reader = input._reader;
    }
    async readMetadata() {
        return this.metadataPromise ??= (async () => {
            // Keep loading until we find the first frame header
            while (!this.firstFrameHeader && !this.lastSampleLoaded) {
                await this.advanceReader();
            }
            // There has to be a frame if this demuxer got selected
            const header = this.firstFrameHeader;
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(header);
            if (header.channelConfiguration === 0) {
                // The channel layout comes from the PCE at the start of the frame's raw data block
                const headerSize = header.crcCheck === null ? _adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_ADTS_FRAME_HEADER_SIZE */ .gc : _adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$;
                let slice = this.reader.requestSlice(header.startPos + headerSize, header.frameLength - headerSize);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice) {
                    throw new Error('Invalid ADTS file: the first frame is cut off.');
                }
                const result = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .readAdtsProgramConfigElement */ .Zf)((0,_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readBytes */ .io)(slice, header.frameLength - headerSize));
                if (!result) {
                    throw new Error('Invalid ADTS file: frames with channel configuration 0 must begin with a program config'
                        + ' element.');
                }
                this.numberOfChannels = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .getAacProgramConfigElementChannelCount */ .Yc)(result.programConfigElement);
            }
            else {
                this.numberOfChannels = _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .aacChannelMap */ .Ti[header.channelConfiguration];
            }
            // Create the single audio track
            this.trackBackings = [new AdtsAudioTrackBacking(this)];
        })();
    }
    async advanceReader() {
        let header;
        if (this.lastLoadedPos === 0) {
            // Start at the first confirmed frame, not at a false sync word in junk before it
            const startPos = await (0,_id3_js__WEBPACK_IMPORTED_MODULE_2__/* .skipId3V2Tags */ .Rg)(this.reader, 0);
            header = await (0,_adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readConfirmedAdtsFrameHeader */ .Ct)(this.reader, startPos, 4096, null);
        }
        else {
            // The next frame starts where the previous one ended
            let slice = this.reader.requestSliceRange(this.lastLoadedPos, _adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_ADTS_FRAME_HEADER_SIZE */ .gc, _adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            header = slice && (0,_adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAdtsFrameHeader */ .lh)(slice);
            if (!header) {
                // Something else follows, like ID3v2 tags (timed metadata in HLS packed audio) or junk, so let's resync
                // on the next confirmed frame of the stream
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.firstFrameHeader);
                const startPos = await (0,_id3_js__WEBPACK_IMPORTED_MODULE_2__/* .skipId3V2Tags */ .Rg)(this.reader, this.lastLoadedPos);
                header = await (0,_adts_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readConfirmedAdtsFrameHeader */ .Ct)(this.reader, startPos, 2 ** 16, this.firstFrameHeader);
            }
        }
        if (!header) {
            this.lastSampleLoaded = true;
            return;
        }
        if (this.reader.fileSize !== null && header.startPos + header.frameLength > this.reader.fileSize) {
            // Frame doesn't fit in the rest of the file
            this.lastSampleLoaded = true;
            return;
        }
        this.firstFrameHeader ??= header;
        const sampleRate = _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .aacFrequencyTable */ .Im[this.firstFrameHeader.samplingFrequencyIndex];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(sampleRate !== undefined);
        if (header.samplingFrequencyIndex !== this.firstFrameHeader.samplingFrequencyIndex) {
            // Since a track can only have one sample rate, the stream ends here
            _logging_js__WEBPACK_IMPORTED_MODULE_7__/* .Logging */ .y._warn(`The sample rate changes mid-stream (from ${sampleRate} Hz to`
                + ` ${_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .aacFrequencyTable */ .Im[header.samplingFrequencyIndex]} Hz), which isn't properly supported or`
                + ` handled by Mediabunny.`);
            this.lastSampleLoaded = true;
            return;
        }
        const sample = {
            timestamp: this.nextTimestampInSamples / sampleRate,
            duration: SAMPLES_PER_AAC_FRAME / sampleRate,
            dataStart: header.startPos,
            dataSize: header.frameLength,
        };
        this.loadedSamples.push(sample);
        this.nextTimestampInSamples += SAMPLES_PER_AAC_FRAME;
        this.lastLoadedPos = header.startPos + header.frameLength;
    }
    async getMimeType() {
        return 'audio/aac';
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.trackBackings;
    }
    async getMetadataTags() {
        const release = await this.readingMutex.acquire();
        try {
            await this.readMetadata();
            if (this.metadataTags) {
                return this.metadataTags;
            }
            this.metadataTags = {};
            let currentPos = 0;
            while (true) {
                let headerSlice = this.reader.requestSlice(currentPos, _id3_js__WEBPACK_IMPORTED_MODULE_2__/* .ID3_V2_HEADER_SIZE */ .sY);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(headerSlice))
                    headerSlice = await headerSlice;
                if (!headerSlice)
                    break;
                const id3V2Header = (0,_id3_js__WEBPACK_IMPORTED_MODULE_2__/* .readId3V2Header */ .IX)(headerSlice);
                if (!id3V2Header) {
                    break;
                }
                let contentSlice = this.reader.requestSlice(headerSlice.filePos, id3V2Header.size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(contentSlice))
                    contentSlice = await contentSlice;
                if (!contentSlice)
                    break;
                (0,_id3_js__WEBPACK_IMPORTED_MODULE_2__/* .parseId3V2Tag */ .cG)(contentSlice, id3V2Header, this.metadataTags);
                currentPos = headerSlice.filePos + id3V2Header.size;
            }
            return this.metadataTags;
        }
        finally {
            release();
        }
    }
}
class AdtsAudioTrackBacking {
    constructor(demuxer) {
        this.demuxer = demuxer;
    }
    getType() {
        return 'audio';
    }
    getNumber() {
        return 1;
    }
    getTimeResolution() {
        return this.getSampleRate();
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        return null; // No way
    }
    async getLiveRefreshInterval() {
        return null;
    }
    getName() {
        return null;
    }
    getLanguageCode() {
        return _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .UNDETERMINED_LANGUAGE */ .IR;
    }
    getCodec() {
        return 'aac';
    }
    getInternalCodecId() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return this.demuxer.firstFrameHeader.objectType;
    }
    getNumberOfChannels() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.demuxer.numberOfChannels !== null);
        return this.demuxer.numberOfChannels;
    }
    getSampleRate() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        const sampleRate = _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .aacFrequencyTable */ .Im[this.demuxer.firstFrameHeader.samplingFrequencyIndex];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(sampleRate !== undefined);
        return sampleRate;
    }
    getDisposition() {
        return {
            ..._metadata_js__WEBPACK_IMPORTED_MODULE_3__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
        };
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return {
            codec: `mp4a.40.${this.demuxer.firstFrameHeader.objectType}`,
            numberOfChannels: this.getNumberOfChannels(),
            sampleRate: this.getSampleRate(),
        };
    }
    async getPacketAtIndex(sampleIndex, options) {
        if (sampleIndex === -1) {
            return null;
        }
        const rawSample = this.demuxer.loadedSamples[sampleIndex];
        if (!rawSample) {
            return null;
        }
        let data;
        if (options.metadataOnly) {
            data = _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T;
        }
        else {
            let slice = this.demuxer.reader.requestSlice(rawSample.dataStart, rawSample.dataSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice) {
                return null; // Data didn't fit into the rest of the file
            }
            data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readBytes */ .io)(slice, rawSample.dataSize);
        }
        return new _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .EncodedPacket */ .Z(data, 'key', rawSample.timestamp, rawSample.duration, sampleIndex, rawSample.dataSize);
    }
    getFirstPacket(options) {
        return this.getPacketAtIndex(0, options);
    }
    async getNextPacket(packet, options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const sampleIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchExact */ .pl)(this.demuxer.loadedSamples, packet.timestamp, x => x.timestamp);
            if (sampleIndex === -1) {
                throw new Error('Packet was not created from this track.');
            }
            const nextIndex = sampleIndex + 1;
            // Ensure the next sample exists
            while (nextIndex >= this.demuxer.loadedSamples.length
                && !this.demuxer.lastSampleLoaded) {
                await this.demuxer.advanceReader();
            }
            return this.getPacketAtIndex(nextIndex, options);
        }
        finally {
            release();
        }
    }
    async getPacket(timestamp, options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const sampleRate = this.getSampleRate();
            const snappedTimestamp = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .roundIfAlmostInteger */ .aI)(timestamp * sampleRate) / sampleRate;
            while (true) {
                const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(this.demuxer.loadedSamples, snappedTimestamp, x => x.timestamp);
                if (index === -1 && this.demuxer.loadedSamples.length > 0) {
                    // We're before the first sample
                    return null;
                }
                if (this.demuxer.lastSampleLoaded) {
                    // All data is loaded, return what we found
                    return this.getPacketAtIndex(index, options);
                }
                if (index >= 0 && index + 1 < this.demuxer.loadedSamples.length) {
                    // The next packet also exists, we're done
                    return this.getPacketAtIndex(index, options);
                }
                // Otherwise, keep loading data
                await this.demuxer.advanceReader();
            }
        }
        finally {
            release();
        }
    }
    getKeyPacket(timestamp, options) {
        return this.getPacket(timestamp, options);
    }
    getNextKeyPacket(packet, options) {
        return this.getNextPacket(packet, options);
    }
}


/***/ },

/***/ 8185
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Ct: () => (/* binding */ readConfirmedAdtsFrameHeader),
/* harmony export */   Y$: () => (/* binding */ MAX_ADTS_FRAME_HEADER_SIZE),
/* harmony export */   gc: () => (/* binding */ MIN_ADTS_FRAME_HEADER_SIZE),
/* harmony export */   lh: () => (/* binding */ readAdtsFrameHeader)
/* harmony export */ });
/* harmony import */ var _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(8136);
/* harmony import */ var _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6713);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */




const MIN_ADTS_FRAME_HEADER_SIZE = 7;
const MAX_ADTS_FRAME_HEADER_SIZE = 9;
const readConfirmedAdtsFrameHeader = async (reader, startPos, searchLength, ref) => {
    const headersMatch = (a, b) => a.objectType === b.objectType
        && a.samplingFrequencyIndex === b.samplingFrequencyIndex
        && a.channelConfiguration === b.channelConfiguration;
    let slice = reader.requestSliceRange(startPos, MIN_ADTS_FRAME_HEADER_SIZE, searchLength + MAX_ADTS_FRAME_HEADER_SIZE);
    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
        slice = await slice;
    if (!slice) {
        return null;
    }
    // A header is only confirmed by what follows it, since sync words show up in junk all the time
    for (let pos = startPos; pos < Math.min(startPos + searchLength, slice.end); pos++) {
        slice.filePos = pos;
        if ((0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readU8 */ .eo)(slice) !== 0xff) {
            continue;
        }
        slice.filePos = pos;
        const header = readAdtsFrameHeader(slice);
        if (!header || (ref && !headersMatch(header, ref))) {
            continue;
        }
        const frameEndPos = pos + header.frameLength;
        if (frameEndPos === reader.fileSize) {
            // The frame ends the file
            return header;
        }
        let nextSlice = reader.requestSliceRange(frameEndPos, MIN_ADTS_FRAME_HEADER_SIZE, MAX_ADTS_FRAME_HEADER_SIZE);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(nextSlice))
            nextSlice = await nextSlice;
        const nextHeader = nextSlice && readAdtsFrameHeader(nextSlice);
        if (nextHeader && headersMatch(header, nextHeader)) {
            return header;
        }
    }
    return null;
};
const readAdtsFrameHeader = (slice) => {
    // https://wiki.multimedia.cx/index.php/ADTS (last visited: 2025/08/17)
    const startPos = slice.filePos;
    if (slice.remainingLength < MIN_ADTS_FRAME_HEADER_SIZE) {
        return null;
    }
    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readBytes */ .io)(slice, MIN_ADTS_FRAME_HEADER_SIZE);
    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_0__/* .Bitstream */ ._(bytes);
    const syncword = bitstream.readBits(12);
    if (syncword !== 0b1111_11111111) {
        return null;
    }
    bitstream.skipBits(1); // MPEG version
    const layer = bitstream.readBits(2);
    if (layer !== 0) {
        return null;
    }
    const protectionAbsence = bitstream.readBits(1);
    const objectType = bitstream.readBits(2) + 1;
    const samplingFrequencyIndex = bitstream.readBits(4);
    if (samplingFrequencyIndex >= _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .aacFrequencyTable */ .Im.length) {
        return null;
    }
    bitstream.skipBits(1); // Private bit
    const channelConfiguration = bitstream.readBits(3);
    bitstream.skipBits(1); // Originality
    bitstream.skipBits(1); // Home
    bitstream.skipBits(1); // Copyright ID bit
    bitstream.skipBits(1); // Copyright ID start
    const frameLength = bitstream.readBits(13);
    bitstream.skipBits(11); // Buffer fullness
    const numberOfAacFrames = bitstream.readBits(2) + 1;
    if (numberOfAacFrames !== 1) {
        return null; // Not supported
    }
    let crcCheck = null;
    if (protectionAbsence === 0) { // CRC
        if (slice.remainingLength < 2) {
            return null;
        }
        crcCheck = (0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readU16Be */ .mH)(slice);
    }
    if (frameLength < slice.filePos - startPos) {
        return null; // The frame must at least contain its own header
    }
    return {
        objectType,
        samplingFrequencyIndex,
        channelConfiguration,
        frameLength,
        numberOfAacFrames,
        crcCheck,
        startPos,
    };
};


/***/ },

/***/ 2455
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   U4: () => (/* binding */ createAes128CbcDecryptStream),
/* harmony export */   UP: () => (/* binding */ Aes128CbcContext),
/* harmony export */   ye: () => (/* binding */ AES_128_BLOCK_SIZE)
/* harmony export */ });
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */


// Inspired in part by https://github.com/halloweeks/AES-128-CBC/blob/main/AES_128_CBC.h
const AES_128_BLOCK_SIZE = 16;
const Te4 = new Uint32Array(256);
const Td0 = new Uint32Array(256);
const Td1 = new Uint32Array(256);
const Td2 = new Uint32Array(256);
const Td3 = new Uint32Array(256);
const Td4 = new Uint32Array(256);
const rcon = new Uint32Array(10);
let tablesGenerated = false;
// Generating the tables once is much more bundle size-efficient than shipping them in the bundle (entropy ftw)
const generateAesTables = () => {
    const sbox = new Uint8Array(256);
    const log = new Uint8Array(256);
    const pow = new Uint8Array(256);
    // 1. Generate GF(2^8) log/exp tables
    // Primitive polynomial: x^8 + x^4 + x^3 + x + 1 (0x11B)
    for (let i = 0, p = 1; i < 256; i++) {
        pow[i] = p;
        log[p] = i;
        p = p ^ (p << 1) ^ (p & 0x80 ? 0x11B : 0);
    }
    // Helper: GF(2^8) multiplication
    const mul = (a, b) => (a && b) ? pow[(log[a] + log[b]) % 255] : 0;
    // 2. Generate S-Box and Inverse S-Box
    sbox[0] = 0x63; // Special case for 0
    // Loop for inverse (using log/exp) and Affine Transform
    for (let i = 1; i < 256; i++) {
        const x = pow[255 - log[i]]; // Multiplicative inverse
        let s = x ^ (x << 1) ^ (x << 2) ^ (x << 3) ^ (x << 4);
        s = (s >>> 8) ^ (s & 0xFF) ^ 0x63; // Affine transform
        sbox[i] = s;
    }
    // 3. Fill Tables
    for (let i = 0; i < 256; i++) {
        const s = sbox[i]; // Forward S-Box value
        const is = sbox.indexOf(i); // Inverse S-Box value
        // Te4: Forward S-Box packed
        Te4[i] = (s << 24) | (s << 16) | (s << 8) | s;
        // Td4: Inverse S-Box packed
        Td4[i] = (is << 24) | (is << 16) | (is << 8) | is;
        // Td0-Td3: Inverse MixColumns applied to Inverse S-Box
        // Coefficients: 0x0E, 0x09, 0x0D, 0x0B (Order specific to Td0 structure)
        const b0 = mul(is, 0x0E);
        const b1 = mul(is, 0x09);
        const b2 = mul(is, 0x0D);
        const b3 = mul(is, 0x0B);
        const w = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3;
        Td0[i] = w;
        Td1[i] = (w >>> 8) | (w << 24); // Rotate right 8
        Td2[i] = (w >>> 16) | (w << 16); // Rotate right 16
        Td3[i] = (w >>> 24) | (w << 8); // Rotate right 24
    }
    // 4. Generate Rcon
    let r = 1;
    for (let i = 0; i < 10; i++) {
        rcon[i] = r << 24;
        r = (r << 1) ^ (r & 0x80 ? 0x11B : 0);
    }
    tablesGenerated = true;
};
/** A context for doing AES-128-CBC operations. Better than the Web Crypto API since we can stream it. */
class Aes128CbcContext {
    constructor() {
        this.roundkey = new Uint32Array(44);
        this.iv = new Uint32Array(AES_128_BLOCK_SIZE / Uint32Array.BYTES_PER_ELEMENT);
        this.in = new Uint8Array(AES_128_BLOCK_SIZE);
        this.out = new Uint8Array(AES_128_BLOCK_SIZE);
        this.inView = new DataView(this.in.buffer);
        this.outView = new DataView(this.out.buffer);
    }
    init({ key, iv }) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .assert */ .vA)(key.byteLength === 16);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .assert */ .vA)(iv.byteLength === 16);
        if (!tablesGenerated) {
            generateAesTables();
        }
        const keyView = new DataView(key.buffer, key.byteOffset, key.byteLength);
        const ivView = new DataView(iv.buffer, iv.byteOffset, iv.byteLength);
        this.roundkey[0] = keyView.getUint32(0, false);
        this.roundkey[1] = keyView.getUint32(4, false);
        this.roundkey[2] = keyView.getUint32(8, false);
        this.roundkey[3] = keyView.getUint32(12, false);
        this.iv[0] = ivView.getUint32(0, false);
        this.iv[1] = ivView.getUint32(4, false);
        this.iv[2] = ivView.getUint32(8, false);
        this.iv[3] = ivView.getUint32(12, false);
        for (let index = 4; index < 44; index += 4) {
            const temp = this.roundkey[index - 1];
            this.roundkey[index] = this.roundkey[index - 4]
                ^ (Te4[(temp >>> 16) & 0xff] & 0xff000000)
                ^ (Te4[(temp >>> 8) & 0xff] & 0x00ff0000)
                ^ (Te4[(temp >>> 0) & 0xff] & 0x0000ff00)
                ^ (Te4[(temp >>> 24) & 0xff] & 0x000000ff)
                ^ rcon[(index / 4) - 1];
            this.roundkey[index + 1] = this.roundkey[index - 3] ^ this.roundkey[index];
            this.roundkey[index + 2] = this.roundkey[index - 2] ^ this.roundkey[index + 1];
            this.roundkey[index + 3] = this.roundkey[index - 1] ^ this.roundkey[index + 2];
        }
        // Invert the order of the round keys
        for (let i = 0, j = 40; i < j; i += 4, j -= 4) {
            for (let k = 0; k < 4; k++) {
                const temp = this.roundkey[i + k];
                this.roundkey[i + k] = this.roundkey[j + k];
                this.roundkey[j + k] = temp;
            }
        }
        // Apply Inverse MixColumn transform to all round keys except first and last
        for (let index = 4; index < 40; index += 4) {
            for (let k = 0; k < 4; k++) {
                const rk = this.roundkey[index + k];
                this.roundkey[index + k]
                    = Td0[Te4[(rk >>> 24) & 0xff] & 0xff]
                        ^ Td1[Te4[(rk >>> 16) & 0xff] & 0xff]
                        ^ Td2[Te4[(rk >>> 8) & 0xff] & 0xff]
                        ^ Td3[Te4[(rk >>> 0) & 0xff] & 0xff];
            }
        }
    }
    decrypt() {
        let s0 = this.inView.getUint32(0, false) ^ this.roundkey[0];
        let s1 = this.inView.getUint32(4, false) ^ this.roundkey[1];
        let s2 = this.inView.getUint32(8, false) ^ this.roundkey[2];
        let s3 = this.inView.getUint32(12, false) ^ this.roundkey[3];
        // Store input for CBC XOR later
        const temp0 = this.inView.getUint32(0, false);
        const temp1 = this.inView.getUint32(4, false);
        const temp2 = this.inView.getUint32(8, false);
        const temp3 = this.inView.getUint32(12, false);
        let t0, t1, t2, t3;
        // Rounds 1-9
        for (let round = 1; round < 10; round++) {
            const offset = round * 4;
            t0 = Td0[s0 >>> 24]
                ^ Td1[(s3 >>> 16) & 0xff]
                ^ Td2[(s2 >>> 8) & 0xff]
                ^ Td3[s1 & 0xff]
                ^ this.roundkey[offset];
            t1 = Td0[s1 >>> 24]
                ^ Td1[(s0 >>> 16) & 0xff]
                ^ Td2[(s3 >>> 8) & 0xff]
                ^ Td3[s2 & 0xff]
                ^ this.roundkey[offset + 1];
            t2 = Td0[s2 >>> 24]
                ^ Td1[(s1 >>> 16) & 0xff]
                ^ Td2[(s0 >>> 8) & 0xff]
                ^ Td3[s3 & 0xff]
                ^ this.roundkey[offset + 2];
            t3 = Td0[s3 >>> 24]
                ^ Td1[(s2 >>> 16) & 0xff]
                ^ Td2[(s1 >>> 8) & 0xff]
                ^ Td3[s0 & 0xff]
                ^ this.roundkey[offset + 3];
            s0 = t0;
            s1 = t1;
            s2 = t2;
            s3 = t3;
        }
        // Final Round (10)
        const f0 = (Td4[(s0 >>> 24) & 0xff] & 0xff000000)
            ^ (Td4[(s3 >>> 16) & 0xff] & 0x00ff0000)
            ^ (Td4[(s2 >>> 8) & 0xff] & 0x0000ff00)
            ^ (Td4[(s1 >>> 0) & 0xff] & 0x000000ff)
            ^ this.roundkey[40];
        const f1 = (Td4[(s1 >>> 24) & 0xff] & 0xff000000)
            ^ (Td4[(s0 >>> 16) & 0xff] & 0x00ff0000)
            ^ (Td4[(s3 >>> 8) & 0xff] & 0x0000ff00)
            ^ (Td4[(s2 >>> 0) & 0xff] & 0x000000ff)
            ^ this.roundkey[41];
        const f2 = (Td4[(s2 >>> 24) & 0xff] & 0xff000000)
            ^ (Td4[(s1 >>> 16) & 0xff] & 0x00ff0000)
            ^ (Td4[(s0 >>> 8) & 0xff] & 0x0000ff00)
            ^ (Td4[(s3 >>> 0) & 0xff] & 0x000000ff)
            ^ this.roundkey[42];
        const f3 = (Td4[(s3 >>> 24) & 0xff] & 0xff000000)
            ^ (Td4[(s2 >>> 16) & 0xff] & 0x00ff0000)
            ^ (Td4[(s1 >>> 8) & 0xff] & 0x0000ff00)
            ^ (Td4[(s0 >>> 0) & 0xff] & 0x000000ff)
            ^ this.roundkey[43];
        // CBC XOR and output
        this.outView.setUint32(0, f0 ^ this.iv[0], false);
        this.outView.setUint32(4, f1 ^ this.iv[1], false);
        this.outView.setUint32(8, f2 ^ this.iv[2], false);
        this.outView.setUint32(12, f3 ^ this.iv[3], false);
        // Update IV for next block
        this.iv[0] = temp0;
        this.iv[1] = temp1;
        this.iv[2] = temp2;
        this.iv[3] = temp3;
    }
}
const createAes128CbcDecryptStream = (reader, getInit, close) => {
    let initted = false;
    let closed = false;
    let pos = 0;
    const CHUNK_SIZE = 2 ** 16;
    const BLOCK_SIZE = 16;
    const aesContext = new Aes128CbcContext();
    const closeOnce = () => {
        if (!closed) {
            closed = true;
            close();
        }
    };
    return new ReadableStream({
        pull: async (controller) => {
            try {
                if (!initted) {
                    aesContext.init(await getInit());
                    initted = true;
                }
                const requestedLength = CHUNK_SIZE + BLOCK_SIZE;
                let nextSlice = reader.requestSliceRange(pos, 0, requestedLength);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .isThenable */ .Qg)(nextSlice))
                    nextSlice = await nextSlice;
                if (!nextSlice || nextSlice.length === 0) {
                    // Due to padding, this should never happen
                    throw new Error('Invalid ciphertext.');
                }
                const sliceLength = nextSlice.length;
                if (sliceLength % 16 !== 0) {
                    throw new Error('Invalid ciphertext.');
                }
                const bytesToRead = sliceLength === requestedLength
                    ? sliceLength - BLOCK_SIZE // Don't read the last block
                    : sliceLength;
                const input = (0,_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .readBytes */ .io)(nextSlice, bytesToRead);
                const output = new Uint8Array(bytesToRead);
                for (let i = 0; i < bytesToRead; i += 16) {
                    aesContext.in.set(input.subarray(i, i + 16));
                    aesContext.decrypt();
                    output.set(aesContext.out, i);
                }
                if (bytesToRead < sliceLength) {
                    controller.enqueue(output);
                    pos += bytesToRead;
                }
                else {
                    // This is the last chunk
                    const paddingLength = output[bytesToRead - 1];
                    if (paddingLength === 0 || paddingLength > 16) {
                        throw new Error('Invalid PKCS#7 padding. Incorrect key or corrupted data.');
                    }
                    const trimmedOutput = output.subarray(0, bytesToRead - paddingLength); // PKCS#7 padding
                    controller.enqueue(trimmedOutput);
                    controller.close();
                    closeOnce();
                }
            }
            catch (error) {
                closeOnce();
                throw error;
            }
        },
        cancel: () => {
            closeOnce();
        },
    });
};


/***/ },

/***/ 4020
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   B: () => (/* binding */ Demuxer)
/* harmony export */ });
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
class Demuxer {
    constructor(input) {
        this.input = input;
    }
    dispose() {
        // Can be overridden
    }
}


/***/ },

/***/ 780
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   D: () => (/* binding */ FlacDemuxer)
/* harmony export */ });
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9695);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4020);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5098);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(5305);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(5607);
/* harmony import */ var _flac_misc_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(8850);
/* harmony import */ var _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(8136);
/* harmony import */ var _id3_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(3794);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */









class FlacDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_1__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.loadedSamples = []; // All samples from the start of the file to lastLoadedPos
        this.metadataPromise = null;
        this.trackBacking = null;
        this.metadataTags = {};
        this.audioInfo = null;
        this.lastLoadedPos = null;
        this.blockingBit = null;
        this.readingMutex = new _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .AsyncMutex */ .aD();
        this.lastSampleLoaded = false;
        this.reader = input._reader;
    }
    async getMetadataTags() {
        await this.readMetadata();
        return this.metadataTags;
    }
    async getTrackBackings() {
        await this.readMetadata();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.trackBacking);
        return [this.trackBacking];
    }
    async getMimeType() {
        return 'audio/flac';
    }
    async readMetadata() {
        return (this.metadataPromise ??= (async () => {
            // Read all ID3v2 tags at the start of the file
            let currentPos = 0;
            while (true) {
                let headerSlice = this.reader.requestSlice(currentPos, _id3_js__WEBPACK_IMPORTED_MODULE_8__/* .ID3_V2_HEADER_SIZE */ .sY);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(headerSlice))
                    headerSlice = await headerSlice;
                if (!headerSlice) {
                    break;
                }
                const id3V2Header = (0,_id3_js__WEBPACK_IMPORTED_MODULE_8__/* .readId3V2Header */ .IX)(headerSlice);
                if (!id3V2Header) {
                    break;
                }
                let contentSlice = this.reader.requestSlice(headerSlice.filePos, id3V2Header.size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(contentSlice))
                    contentSlice = await contentSlice;
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(contentSlice);
                (0,_id3_js__WEBPACK_IMPORTED_MODULE_8__/* .parseId3V2Tag */ .cG)(contentSlice, id3V2Header, this.metadataTags);
                currentPos = headerSlice.filePos + id3V2Header.size;
            }
            currentPos += 4; // Skip 'fLaC'
            while (this.reader.fileSize === null
                || currentPos < this.reader.fileSize) {
                let sizeSlice = this.reader.requestSlice(currentPos, 4);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(sizeSlice))
                    sizeSlice = await sizeSlice;
                currentPos += 4;
                if (sizeSlice === null) {
                    throw new Error(`Metadata block at position ${currentPos} is too small! Corrupted file.`);
                }
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(sizeSlice);
                const byte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU8 */ .eo)(sizeSlice); // first bit: isLastMetadata, remaining 7 bits: metaBlockType
                const size = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU24Be */ .n2)(sizeSlice);
                const isLastMetadata = (byte & 0x80) !== 0;
                const metaBlockType = byte & 0x7f;
                switch (metaBlockType) {
                    case _codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .FlacBlockType */ .A3.STREAMINFO: {
                        // Parse streaminfo block
                        // https://www.rfc-editor.org/rfc/rfc9639.html#section-8.2
                        if (size < 34) {
                            throw new Error(`StreamInfo block at position ${currentPos} is too small! Corrupted file.`);
                        }
                        let streamInfoBlock = this.reader.requestSlice(currentPos, size);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(streamInfoBlock))
                            streamInfoBlock = await streamInfoBlock;
                        if (streamInfoBlock === null) {
                            throw new Error(`StreamInfo block at position ${currentPos} is too small! Corrupted file.`);
                        }
                        const streamInfoBytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(streamInfoBlock, 34);
                        const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_7__/* .Bitstream */ ._(streamInfoBytes);
                        const minimumBlockSize = bitstream.readBits(16);
                        const maximumBlockSize = bitstream.readBits(16);
                        const minimumFrameSize = bitstream.readBits(24);
                        const maximumFrameSize = bitstream.readBits(24);
                        const sampleRate = bitstream.readBits(20);
                        if (sampleRate === 0) {
                            throw new Error('Invalid StreamInfo block: sample rate is 0. Corrupted file.');
                        }
                        const numberOfChannels = bitstream.readBits(3) + 1;
                        bitstream.readBits(5); // bitsPerSample - 1
                        const totalSamples = bitstream.readBits(36);
                        // https://www.w3.org/TR/webcodecs-flac-codec-registration/#audiodecoderconfig-description
                        // description is required, and has to be the following:
                        // 1. The bytes 0x66 0x4C 0x61 0x43 ("fLaC" in ASCII)
                        // 2. A metadata block (called the STREAMINFO block) as described in section 7 of [FLAC]
                        // 3. Optionally (sic) other metadata blocks, that are not used by the specification
                        bitstream.skipBits(16 * 8); // md5 hash
                        const description = new Uint8Array(42);
                        // 1. "fLaC"
                        description.set(new Uint8Array([0x66, 0x4c, 0x61, 0x43]), 0);
                        // 2. STREAMINFO block
                        description.set(new Uint8Array([128, 0, 0, 34]), 4);
                        // 3. Other metadata blocks
                        description.set(streamInfoBytes, 8);
                        this.audioInfo = {
                            numberOfChannels,
                            sampleRate,
                            totalSamples,
                            minimumBlockSize,
                            maximumBlockSize,
                            minimumFrameSize,
                            maximumFrameSize,
                            description,
                        };
                        this.trackBacking = new FlacAudioTrackBacking(this);
                        break;
                    }
                    case _codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .FlacBlockType */ .A3.VORBIS_COMMENT: {
                        // Parse vorbis comment block
                        // https://www.rfc-editor.org/rfc/rfc9639.html#name-vorbis-comment
                        let vorbisCommentBlock = this.reader.requestSlice(currentPos, size);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(vorbisCommentBlock))
                            vorbisCommentBlock = await vorbisCommentBlock;
                        if (!vorbisCommentBlock) {
                            throw new Error(`Vorbis comment block at position ${currentPos} exceeds the file. Corrupted file.`);
                        }
                        (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .readVorbisComments */ .Oc)((0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(vorbisCommentBlock, size), this.metadataTags);
                        break;
                    }
                    case _codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .FlacBlockType */ .A3.PICTURE: {
                        // Parse picture block
                        // https://www.rfc-editor.org/rfc/rfc9639.html#name-picture
                        let pictureBlock = this.reader.requestSlice(currentPos, size);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(pictureBlock))
                            pictureBlock = await pictureBlock;
                        if (!pictureBlock) {
                            throw new Error(`Picture block at position ${currentPos} exceeds the file. Corrupted file.`);
                        }
                        try {
                            const pictureType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU32Be */ .cN)(pictureBlock);
                            const mediaTypeLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU32Be */ .cN)(pictureBlock);
                            const mediaType = _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .textDecoder */ .su.decode((0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(pictureBlock, mediaTypeLength));
                            const descriptionLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU32Be */ .cN)(pictureBlock);
                            const description = _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .textDecoder */ .su.decode((0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(pictureBlock, descriptionLength));
                            // Skip width, height, color depth, number of indexed colors
                            pictureBlock.skip(4 + 4 + 4 + 4);
                            const dataLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU32Be */ .cN)(pictureBlock);
                            const data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(pictureBlock, dataLength);
                            this.metadataTags.images ??= [];
                            this.metadataTags.images.push({
                                data,
                                mimeType: mediaType,
                                // https://www.rfc-editor.org/rfc/rfc9639.html#table13
                                kind: pictureType === 3
                                    ? 'coverFront'
                                    : pictureType === 4
                                        ? 'coverBack'
                                        : 'unknown',
                                description,
                            });
                        }
                        catch {
                            // The lengths inside the block are off, so it's a malformed picture; let's just skip it
                        }
                        break;
                    }
                    default:
                        break;
                }
                currentPos += size;
                if (isLastMetadata) {
                    break;
                }
            }
            // Even if no block was flagged as the last one, the audio frames come after the metadata
            this.lastLoadedPos = currentPos;
            if (!this.audioInfo) {
                throw new Error('Missing STREAMINFO metadata block! Corrupted FLAC file.');
            }
        })());
    }
    async readNextFlacFrame(startPos) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.audioInfo);
        // we expect that there are at least `minimumFrameSize` bytes left in the file
        // Ideally we also want to validate the next header is valid
        // to throw out an accidental sync word
        // The shortest valid FLAC header I can think of, based off the code
        // of readFlacFrameHeader:
        // 4 bytes used for bitstream from syncword to bit depth
        // 1 byte coded number
        // (uncommon values, no bytes read)
        // 1 byte crc
        // --> 6 bytes
        const minimumHeaderLength = 6;
        // If we read everything in readFlacFrameHeader, we read 16 bytes
        const maximumHeaderLength = 16;
        // The shortest valid FLAC frame per RFC 9639:
        // 6 bytes header (see minimumHeaderLength above)
        // 2 bytes subframe (constant subframe with minimum bit depth,
        //   padded to byte boundary)
        // 2 bytes footer (CRC-16)
        // --> 10 bytes
        const minimumFrameLength = 10;
        // The longest valid FLAC frame per RFC 9639:
        // https://www.rfc-editor.org/rfc/rfc9639.html#name-prediction
        // https://www.rfc-editor.org/rfc/rfc9639.html#name-frame-structure
        // maximumBlockSize * numberOfChannels * 4 bytes (max 32 bps verbatim)
        // + 16 bytes header (see maximumHeaderSize above)
        // + 2 bytes footer (CRC-16)
        const maximumFrameLength = this.audioInfo.maximumBlockSize
            * this.audioInfo.numberOfChannels
            * 4
            + maximumHeaderLength
            + 2;
        // Per RFC 9639, a value of 0 means "unknown" for frame sizes.
        const effectiveMinFrameSize = this.audioInfo.minimumFrameSize || minimumFrameLength;
        const effectiveMaxFrameSize = this.audioInfo.maximumFrameSize || maximumFrameLength;
        const maximumSliceLength = effectiveMaxFrameSize + maximumHeaderLength;
        const slice = await this.reader.requestSliceRange(startPos, minimumHeaderLength, maximumSliceLength);
        if (!slice) {
            return null;
        }
        const frameHeader = this.readFlacFrameHeader(slice);
        if (!frameHeader) {
            return null;
        }
        // We don't know exactly how long the packet is, we only know the `minimumFrameSize` and `maximumFrameSize`
        // The packet is over if the next 2 bytes are the sync word followed by a valid header
        // or the end of the file is reached
        // The next sync word is expected at earliest when `minimumFrameSize` is reached,
        // we can skip over anything before that
        slice.filePos = startPos + effectiveMinFrameSize;
        while (true) {
            // Reached end of the file, packet is over
            if (slice.filePos > slice.end - minimumHeaderLength) {
                return {
                    num: frameHeader.num,
                    blockSize: frameHeader.blockSize,
                    sampleRate: frameHeader.sampleRate,
                    size: slice.end - startPos,
                    isLastFrame: true,
                };
            }
            const nextByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU8 */ .eo)(slice);
            if (nextByte === 0xff) {
                const positionBeforeReading = slice.filePos;
                const byteAfterNextByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU8 */ .eo)(slice);
                const expected = this.blockingBit === 1 ? 0b1111_1001 : 0b1111_1000;
                if (byteAfterNextByte !== expected) {
                    slice.filePos = positionBeforeReading;
                    continue;
                }
                slice.skip(-2);
                const lengthIfNextFlacFrameHeaderIsLegit = slice.filePos - startPos;
                const nextFrameHeader = this.readFlacFrameHeader(slice);
                if (!nextFrameHeader) {
                    slice.filePos = positionBeforeReading;
                    continue;
                }
                // Ensure the frameOrSampleNum is consecutive.
                // https://github.com/Vanilagy/mediabunny/issues/194
                // Concatenated files that restart their numbering therefore end at the join, which is intended.
                if (this.blockingBit === 0) {
                    // Case A: If the stream is fixed block size, this is the frame number, which increments by 1
                    if (nextFrameHeader.num - frameHeader.num !== 1) {
                        slice.filePos = positionBeforeReading;
                        continue;
                    }
                }
                else {
                    // Case B: If the stream is variable block size, this is the sample number, which increments by
                    // amount of samples in a frame.
                    if (nextFrameHeader.num - frameHeader.num !== frameHeader.blockSize) {
                        slice.filePos = positionBeforeReading;
                        continue;
                    }
                }
                return {
                    num: frameHeader.num,
                    blockSize: frameHeader.blockSize,
                    sampleRate: frameHeader.sampleRate,
                    size: lengthIfNextFlacFrameHeaderIsLegit,
                    isLastFrame: false,
                };
            }
        }
    }
    readFlacFrameHeader(slice) {
        // In this function, generally it is not safe to throw errors.
        // We might end up here because we stumbled upon a syncword,
        // but the data might not actually be a FLAC frame, it might be random bitstream
        // data, in that case we should return null and continue.
        const startOffset = slice.filePos;
        // https://www.rfc-editor.org/rfc/rfc9639.html#section-9.1
        // Each frame MUST start on a byte boundary and start with the 15-bit frame
        // sync code 0b111111111111100. Following the sync code is the blocking strategy
        // bit, which MUST NOT change during the audio stream.
        const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(slice, 4);
        const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_7__/* .Bitstream */ ._(bytes);
        const bits = bitstream.readBits(15);
        if (bits !== 0b111111111111100) {
            // This cannot be a valid FLAC frame, must start with the syncword
            return null;
        }
        const blockingBit = bitstream.readBits(1);
        if (this.blockingBit !== null && blockingBit !== this.blockingBit) {
            // This cannot be a valid FLAC frame, the blocking strategy changed
            return null;
        }
        const blockSizeOrUncommon = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .getBlockSizeOrUncommon */ .iv)(bitstream.readBits(4));
        if (!blockSizeOrUncommon) {
            // This cannot be a valid FLAC frame, the syncword was just coincidental
            return null;
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.audioInfo);
        const sampleRateOrUncommon = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .getSampleRateOrUncommon */ .oP)(bitstream.readBits(4), this.audioInfo.sampleRate);
        if (!sampleRateOrUncommon) {
            // This cannot be a valid FLAC frame, the syncword was just coincidental
            return null;
        }
        bitstream.readBits(4); // channel count
        bitstream.readBits(3); // bit depth
        const reservedZero = bitstream.readBits(1); // reserved zero
        if (reservedZero !== 0) {
            // This cannot be a valid FLAC frame, the syncword was just coincidental
            return null;
        }
        // Callers guarantee the minimum header length, but the rest depends on the fields, so let's make sure it's
        // actually there. The number of leading ones in the coded number's first byte gives its length.
        const codedNumberFirstByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU8 */ .eo)(slice);
        slice.skip(-1);
        const codedNumberLength = Math.max(Math.clz32(~codedNumberFirstByte << 24), 1);
        const headerLength = 4
            + codedNumberLength
            + (blockSizeOrUncommon === 'uncommon-u16' ? 2 : blockSizeOrUncommon === 'uncommon-u8' ? 1 : 0)
            + (sampleRateOrUncommon === 'uncommon-u8' ? 1 : typeof sampleRateOrUncommon === 'number' ? 0 : 2)
            + 1; // CRC
        if (startOffset + headerLength > slice.end) {
            return null; // Cut off by the end of the file
        }
        const num = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .readCodedNumber */ .X7)(slice);
        const blockSize = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .readBlockSize */ .f6)(slice, blockSizeOrUncommon);
        const sampleRate = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .readSampleRate */ .Ld)(slice, sampleRateOrUncommon);
        if (sampleRate === null) {
            // This cannot be a valid FLAC frame, the syncword was just coincidental
            return null;
        }
        if (sampleRate !== this.audioInfo.sampleRate) {
            // This cannot be a valid FLAC frame, the sample rate is not the same as in the stream info
            return null;
        }
        const size = slice.filePos - startOffset;
        const crc = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readU8 */ .eo)(slice);
        slice.skip(-size);
        slice.skip(-1);
        const crcCalculated = (0,_flac_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .calculateCrc8 */ .Be)((0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(slice, size));
        if (crc !== crcCalculated) {
            // Maybe this wasn't a FLAC frame at all, the syncword was just coincidentally
            // in the bitstream
            return null;
        }
        // Only a legit frame gets to determine the blocking strategy
        this.blockingBit = blockingBit;
        return { num, blockSize, sampleRate };
    }
    async advanceReader() {
        await this.readMetadata();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.lastLoadedPos !== null);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.audioInfo);
        const startPos = this.lastLoadedPos;
        const frame = await this.readNextFlacFrame(startPos);
        if (!frame) {
            // Unexpected case, failed to read next FLAC frame
            // handling gracefully
            this.lastSampleLoaded = true;
            return;
        }
        const lastSample = this.loadedSamples[this.loadedSamples.length - 1];
        const blockOffset = lastSample
            ? lastSample.blockOffset + lastSample.blockSize
            : 0;
        const sample = {
            blockOffset,
            blockSize: frame.blockSize,
            byteOffset: startPos,
            byteSize: frame.size,
        };
        this.lastLoadedPos = this.lastLoadedPos + frame.size;
        this.loadedSamples.push(sample);
        if (frame.isLastFrame) {
            this.lastSampleLoaded = true;
            return;
        }
    }
}
class FlacAudioTrackBacking {
    constructor(demuxer) {
        this.demuxer = demuxer;
    }
    getType() {
        return 'audio';
    }
    getNumber() {
        return 1;
    }
    getCodec() {
        return 'flac';
    }
    getInternalCodecId() {
        return null;
    }
    getNumberOfChannels() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        return this.demuxer.audioInfo.numberOfChannels;
    }
    getSampleRate() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        return this.demuxer.audioInfo.sampleRate;
    }
    getName() {
        return null;
    }
    getLanguageCode() {
        return _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .UNDETERMINED_LANGUAGE */ .IR;
    }
    getTimeResolution() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        return this.demuxer.audioInfo.sampleRate;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        if (this.demuxer.audioInfo.totalSamples === 0) {
            return null;
        }
        return this.demuxer.audioInfo.totalSamples / this.demuxer.audioInfo.sampleRate;
    }
    async getLiveRefreshInterval() {
        return null;
    }
    getDisposition() {
        return {
            ..._metadata_js__WEBPACK_IMPORTED_MODULE_5__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
        };
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        return {
            codec: 'flac',
            numberOfChannels: this.demuxer.audioInfo.numberOfChannels,
            sampleRate: this.demuxer.audioInfo.sampleRate,
            description: this.demuxer.audioInfo.description,
        };
    }
    async getPacket(timestamp, options) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        if (timestamp < 0) {
            return null;
        }
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const timestampInSamples = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .roundIfAlmostInteger */ .aI)(timestamp * this.demuxer.audioInfo.sampleRate);
            while (true) {
                const packetIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .binarySearchLessOrEqual */ .eE)(this.demuxer.loadedSamples, timestampInSamples, x => x.blockOffset);
                if (packetIndex === -1) {
                    if (this.demuxer.lastSampleLoaded) {
                        return null; // There are no packets at all
                    }
                    await this.demuxer.advanceReader();
                    continue;
                }
                const packet = this.demuxer.loadedSamples[packetIndex];
                if (packet.blockOffset + packet.blockSize <= timestampInSamples) {
                    if (this.demuxer.lastSampleLoaded) {
                        return this.getPacketAtIndex(this.demuxer.loadedSamples.length - 1, options);
                    }
                    await this.demuxer.advanceReader();
                    continue;
                }
                return this.getPacketAtIndex(packetIndex, options);
            }
        }
        finally {
            release();
        }
    }
    async getNextPacket(packet, options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const nextIndex = packet.sequenceNumber + 1;
            if (this.demuxer.lastSampleLoaded
                && nextIndex >= this.demuxer.loadedSamples.length) {
                return null;
            }
            // Ensure the next sample exists
            while (nextIndex >= this.demuxer.loadedSamples.length
                && !this.demuxer.lastSampleLoaded) {
                await this.demuxer.advanceReader();
            }
            return this.getPacketAtIndex(nextIndex, options);
        }
        finally {
            release();
        }
    }
    getKeyPacket(timestamp, options) {
        return this.getPacket(timestamp, options);
    }
    getNextKeyPacket(packet, options) {
        return this.getNextPacket(packet, options);
    }
    async getPacketAtIndex(sampleIndex, options) {
        const rawSample = this.demuxer.loadedSamples[sampleIndex];
        if (!rawSample) {
            return null;
        }
        let data;
        if (options.metadataOnly) {
            data = _packet_js__WEBPACK_IMPORTED_MODULE_3__/* .PLACEHOLDER_DATA */ .T;
        }
        else {
            let slice = this.demuxer.reader.requestSlice(rawSample.byteOffset, rawSample.byteSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice) {
                return null; // Data didn't fit into the rest of the file
            }
            data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_4__/* .readBytes */ .io)(slice, rawSample.byteSize);
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.audioInfo);
        const timestamp = rawSample.blockOffset / this.demuxer.audioInfo.sampleRate;
        const duration = rawSample.blockSize / this.demuxer.audioInfo.sampleRate;
        return new _packet_js__WEBPACK_IMPORTED_MODULE_3__/* .EncodedPacket */ .Z(data, 'key', timestamp, duration, sampleIndex, rawSample.byteSize);
    }
    async getFirstPacket(options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            // Ensure the next sample exists
            while (this.demuxer.loadedSamples.length === 0
                && !this.demuxer.lastSampleLoaded) {
                await this.demuxer.advanceReader();
            }
            return this.getPacketAtIndex(0, options);
        }
        finally {
            release();
        }
    }
}


/***/ },

/***/ 8850
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Be: () => (/* binding */ calculateCrc8),
/* harmony export */   Ld: () => (/* binding */ readSampleRate),
/* harmony export */   X7: () => (/* binding */ readCodedNumber),
/* harmony export */   f6: () => (/* binding */ readBlockSize),
/* harmony export */   iv: () => (/* binding */ getBlockSizeOrUncommon),
/* harmony export */   oP: () => (/* binding */ getSampleRateOrUncommon)
/* harmony export */ });
/* harmony import */ var _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(8136);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */



// https://www.rfc-editor.org/rfc/rfc9639.html#name-block-size-bits
const getBlockSizeOrUncommon = (bits) => {
    if (bits === 0b0000) {
        return null;
    }
    else if (bits === 0b0001) {
        return 192;
    }
    else if (bits >= 0b0010 && bits <= 0b0101) {
        return 144 * 2 ** bits;
    }
    else if (bits === 0b0110) {
        return 'uncommon-u8';
    }
    else if (bits === 0b0111) {
        return 'uncommon-u16';
    }
    else if (bits >= 0b1000 && bits <= 0b1111) {
        return 2 ** bits;
    }
    else {
        return null;
    }
};
// https://www.rfc-editor.org/rfc/rfc9639.html#name-sample-rate-bits
const getSampleRateOrUncommon = (sampleRateBits, streamInfoSampleRate) => {
    switch (sampleRateBits) {
        case 0b0000: return streamInfoSampleRate;
        case 0b0001: return 88200;
        case 0b0010: return 176400;
        case 0b0011: return 192000;
        case 0b0100: return 8000;
        case 0b0101: return 16000;
        case 0b0110: return 22050;
        case 0b0111: return 24000;
        case 0b1000: return 32000;
        case 0b1001: return 44100;
        case 0b1010: return 48000;
        case 0b1011: return 96000;
        case 0b1100: return 'uncommon-u8';
        case 0b1101: return 'uncommon-u16';
        case 0b1110: return 'uncommon-u16-10';
        default: return null;
    }
};
// https://www.rfc-editor.org/rfc/rfc9639.html#name-coded-number
const readCodedNumber = (fileSlice) => {
    let ones = 0;
    const bitstream1 = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_0__/* .Bitstream */ ._((0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readBytes */ .io)(fileSlice, 1));
    while (bitstream1.readBits(1) === 1) {
        ones++;
    }
    if (ones === 0) {
        return bitstream1.readBits(7);
    }
    const bitArray = [];
    const extraBytes = ones - 1;
    const bitstream2 = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_0__/* .Bitstream */ ._((0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readBytes */ .io)(fileSlice, extraBytes));
    const firstByteBits = 8 - ones - 1;
    for (let i = 0; i < firstByteBits; i++) {
        bitArray.unshift(bitstream1.readBits(1));
    }
    for (let i = 0; i < extraBytes; i++) {
        for (let j = 0; j < 8; j++) {
            const val = bitstream2.readBits(1);
            if (j < 2) {
                continue;
            }
            bitArray.unshift(val);
        }
    }
    // Arithmetic instead of bit operations, since sample numbers can reach 36 bits
    const encoded = bitArray.reduce((acc, bit, index) => {
        return acc + bit * 2 ** index;
    }, 0);
    return encoded;
};
const readBlockSize = (slice, blockSizeBits) => {
    if (blockSizeBits === 'uncommon-u16') {
        return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU16Be */ .mH)(slice) + 1;
    }
    else if (blockSizeBits === 'uncommon-u8') {
        return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice) + 1;
    }
    else if (typeof blockSizeBits === 'number') {
        return blockSizeBits;
    }
    else {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .assertNever */ .xb)(blockSizeBits);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .assert */ .vA)(false);
    }
};
const readSampleRate = (slice, sampleRateOrUncommon) => {
    if (sampleRateOrUncommon === 'uncommon-u16') {
        return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU16Be */ .mH)(slice);
    }
    if (sampleRateOrUncommon === 'uncommon-u16-10') {
        return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU16Be */ .mH)(slice) * 10;
    }
    if (sampleRateOrUncommon === 'uncommon-u8') {
        return 1000 * (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
    }
    if (typeof sampleRateOrUncommon === 'number') {
        return sampleRateOrUncommon;
    }
    return null;
};
// https://www.rfc-editor.org/rfc/rfc9639.html#section-9.1.1
const calculateCrc8 = (data) => {
    const polynomial = 0x07; // x^8 + x^2 + x^1 + x^0
    let crc = 0x00; // Initialize CRC to 0
    for (const byte of data) {
        crc ^= byte; // XOR byte into least significant byte of crc
        for (let i = 0; i < 8; i++) {
            // For each bit in the byte
            if ((crc & 0x80) !== 0) {
                // If the leftmost bit (MSB) is set
                crc = (crc << 1) ^ polynomial; // Shift left and XOR with polynomial
            }
            else {
                crc <<= 1; // Just shift left
            }
            crc &= 0xff; // Ensure CRC remains 8-bit
        }
    }
    return crc;
};


/***/ },

/***/ 4495
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {


// EXPORTS
__webpack_require__.d(__webpack_exports__, {
  a: () => (/* binding */ HlsDemuxer)
});

// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/codec.js
var src_codec = __webpack_require__(4998);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/demuxer.js
var demuxer = __webpack_require__(4020);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/metadata.js
var metadata = __webpack_require__(5607);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/misc.js
var misc = __webpack_require__(2106);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/reader.js
var src_reader = __webpack_require__(5305);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/hls/hls-misc.js
var hls_misc = __webpack_require__(7972);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/aes.js
var aes = __webpack_require__(2455);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/input.js
var src_input = __webpack_require__(8416);
;// ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/segmented-input.js
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

class SegmentedInput {
    constructor(input, path, trackDeclarations) {
        this.nextInputCacheAge = 0;
        this.inputCache = [];
        this.trackBackingsPromise = null;
        this.firstSegment = null;
        this.hasOnlyKeyPackets = false;
        // Roughly maps local segment timestamps onto actual packet timestamps
        this.learnedSegmentTimestampOffset = null;
        this.segmentMediaOffsets = new WeakMap();
        this.input = input;
        this.path = path;
        this.trackDeclarations = trackDeclarations;
    }
    async getDurationFromMetadata(options) {
        const lastSegment = await this.getSegmentAt(Infinity, {
            skipLiveWait: options.skipLiveWait,
        });
        if (!lastSegment) {
            return null;
        }
        return (lastSegment.timestamp + await this.getFirstSegmentTimestampOffset()) + lastSegment.duration;
    }
    async getUnixTimeForTimestamp(timestamp) {
        // Past the live edge, the last known segment's mapping extrapolates just as precisely, so no need to wait
        let segment = await this.getSegmentAt(timestamp, { skipLiveWait: true });
        segment ??= await this.getFirstSegment({});
        if (!segment || segment.unixEpochTimestamp === null) {
            return null;
        }
        const elapsed = timestamp - (segment.timestamp + await this.getFirstSegmentTimestampOffset());
        return segment.unixEpochTimestamp + elapsed;
    }
    async getTrackBackings() {
        return this.trackBackingsPromise ??= (async () => {
            const backings = [];
            if (this.trackDeclarations) {
                for (const decl of this.trackDeclarations) {
                    if (decl.type === 'video') {
                        const number = (0,misc/* arrayCount */.v$)(backings, x => x.getType() === 'video') + 1;
                        backings.push(new SegmentedInputInputVideoTrackBacking(this, decl, number));
                    }
                    else if (decl.type === 'audio') {
                        const number = (0,misc/* arrayCount */.v$)(backings, x => x.getType() === 'audio') + 1;
                        backings.push(new SegmentedInputInputAudioTrackBacking(this, decl, number));
                    }
                }
            }
            else {
                // There are no declarations, we must determine the tracks from the first segment
                this.firstSegment = await this.getFirstSegment({});
                if (!this.firstSegment) {
                    return [];
                }
                const input = this.getInputForSegment(this.firstSegment);
                const inputTracks = await input.getTracks();
                for (const track of inputTracks) {
                    if (track.type === 'video') {
                        const number = (0,misc/* arrayCount */.v$)(backings, x => x.getType() === 'video') + 1;
                        backings.push(new SegmentedInputInputVideoTrackBacking(this, { type: 'video' }, number));
                    }
                    else if (track.type === 'audio') {
                        const number = (0,misc/* arrayCount */.v$)(backings, x => x.getType() === 'audio') + 1;
                        backings.push(new SegmentedInputInputAudioTrackBacking(this, { type: 'audio' }, number));
                    }
                }
            }
            return backings;
        })();
    }
    getMediaOffset(segment, input) {
        let promise = this.segmentMediaOffsets.get(segment);
        if (promise) {
            return promise;
        }
        promise = (async () => {
            const rawTimestampOffset = await this.getRawTimestampOffset(input);
            if (rawTimestampOffset === null) {
                // Without media timestamps, all we can do is place the media at the segment's timestamp
                return segment.timestamp;
            }
            let mediaOffset = rawTimestampOffset
                + await this.getMediaOffsetForDiscontinuity(segment.discontinuityNumber);
            const period = this.getTimestampWrapPeriod();
            if (period < Infinity) {
                // Media timestamps wrap around periodically (that's how MPEG-TS timestamps work). To make the entire
                // timeline continuous and monotonic (even for live streams that go on forever), we do a simple trick:
                // shift the media timestamps by multiples of the period length so that the first timestamp is closest
                // to the segment's timestamp (which DOES rise monotonically). This even works correctly for
                // non-wrapping formats like fMP4 because for them it's just a noop (or a constant shift for all media).
                const firstTimestamp = await getReferenceFirstTimestamp(input);
                if (firstTimestamp !== null) {
                    const mediaStart = firstTimestamp + mediaOffset;
                    mediaOffset += period * Math.round((segment.timestamp - mediaStart) / period);
                }
            }
            return mediaOffset;
        })();
        this.segmentMediaOffsets.set(segment, promise);
        return promise;
    }
    dispose() {
        for (const entry of this.inputCache) {
            entry.input.dispose();
        }
        this.inputCache.length = 0;
    }
}
const getReferenceFirstTimestamp = async (input) => {
    // Prefer video over audio
    const tracks = await input.getTracks();
    const orderedTracks = [
        ...tracks.filter(x => x.type === 'video'),
        ...tracks.filter(x => x.type !== 'video'),
    ];
    for (const track of orderedTracks) {
        const firstTimestamp = await track.getFirstTimestampOrNull();
        if (firstTimestamp !== null) {
            return firstTimestamp;
        }
    }
    return null;
};
class SegmentedInputInputTrackBacking {
    constructor(segmentedInput, decl, number) {
        this.packetInfos = new WeakMap();
        this.hydrationPromise = null;
        this.firstInputTrack = null;
        this.firstSegment = null;
        this.segmentedInput = segmentedInput;
        this.decl = decl;
        this.number = number;
    }
    hydrate() {
        return this.hydrationPromise ??= (async () => {
            this.segmentedInput.firstSegment ??= await this.segmentedInput.getFirstSegment({});
            if (!this.segmentedInput.firstSegment) {
                throw new Error('Missing first segment, can\'t retrieve track.');
            }
            let currentSegment = this.segmentedInput.firstSegment;
            let track = null;
            // For playlists with sparse tracks (rare af!!), not every segment has every track, so we need to loop to
            // find the first segment that actually contains the track we want.
            while (currentSegment) {
                const input = this.segmentedInput.getInputForSegment(currentSegment);
                const inputTracks = await input.getTracks();
                track = inputTracks.find(x => x.type === this.decl.type && x.number === this.number) ?? null;
                if (track) {
                    break;
                }
                currentSegment = await this.segmentedInput.getNextSegment(currentSegment, {});
            }
            if (!track) {
                throw new Error('No matching track found in underlying media data.');
            }
            this.firstInputTrack = track;
            this.firstSegment = currentSegment;
        })();
    }
    getType() {
        return this.decl.type;
    }
    getNumber() {
        return this.number;
    }
    /** If the backing track is already present, delegate synchronously; otherwise, hydrate first. */
    delegate(fn) {
        if (this.firstInputTrack) {
            return fn();
        }
        return this.hydrate().then(fn);
    }
    async getDecoderConfig() {
        return this.delegate(() => this.firstInputTrack._backing.getDecoderConfig());
    }
    getHasOnlyKeyPackets() {
        return this.delegate(() => {
            return this.segmentedInput.hasOnlyKeyPackets
                || (this.firstInputTrack._backing.getHasOnlyKeyPackets?.() ?? null);
        });
    }
    getPairingMask() {
        return 1n;
    }
    getCodec() {
        return this.delegate(() => this.firstInputTrack._backing.getCodec());
    }
    getInternalCodecId() {
        return this.delegate(() => this.firstInputTrack._backing.getInternalCodecId());
    }
    getDisposition() {
        return this.delegate(() => this.firstInputTrack._backing.getDisposition());
    }
    getLanguageCode() {
        return this.delegate(() => this.firstInputTrack._backing.getLanguageCode());
    }
    getName() {
        return this.delegate(() => this.firstInputTrack._backing.getName());
    }
    getTimeResolution() {
        return this.delegate(() => this.firstInputTrack._backing.getTimeResolution());
    }
    async isRelativeToUnixEpoch() {
        await this.hydrate();
        (0,misc/* assert */.vA)(this.segmentedInput.firstSegment);
        return this.segmentedInput.firstSegment.unixEpochTimestamp === this.segmentedInput.firstSegment.timestamp;
    }
    getUnixTimeForTimestamp(timestamp) {
        return this.segmentedInput.getUnixTimeForTimestamp(timestamp);
    }
    getBitrate() {
        return this.delegate(() => this.firstInputTrack._backing.getBitrate());
    }
    getAverageBitrate() {
        return this.delegate(() => this.firstInputTrack._backing.getAverageBitrate());
    }
    getDurationFromMetadata(options) {
        return this.segmentedInput.getDurationFromMetadata(options);
    }
    getLiveRefreshInterval() {
        return this.segmentedInput.getLiveRefreshInterval();
    }
    async createAdjustedPacket(packet, segment, track) {
        (0,misc/* assert */.vA)(packet.sequenceNumber >= 0);
        (0,misc/* assert */.vA)(this.segmentedInput.firstSegment);
        const mediaOffset = await this.segmentedInput.getMediaOffset(segment, track.input);
        // If we didn't do this then sequence numbers would exceed Number.MAX_SAFE_INTEGER for Unix-timestamped segments
        const segmentTimestampRelativeToFirst = segment.timestamp - this.segmentedInput.firstSegment.timestamp;
        const modified = packet.clone({
            timestamp: (0,misc/* roundToDivisor */.gl)(packet.timestamp + mediaOffset, await track.getTimeResolution()),
            // The 1e8 assumes a max of 100 MB per second, highly unlikely to be hit, so this should guarantee
            // monotonically increasing sequence numbers across segments.
            sequenceNumber: Math.floor(1e8 * segmentTimestampRelativeToFirst) + packet.sequenceNumber,
        });
        this.packetInfos.set(modified, {
            segment,
            track,
            sourcePacket: packet,
        });
        return modified;
    }
    async getFirstPacket(options) {
        await this.hydrate();
        (0,misc/* assert */.vA)(this.firstInputTrack);
        (0,misc/* assert */.vA)(this.firstSegment);
        let currentTrack = this.firstInputTrack;
        let currentSegment = this.firstSegment;
        // Loop until we found a segment with a packet (segments may contain zero packets in rare cases)
        while (true) {
            if (currentTrack) {
                const packet = await currentTrack._backing.getFirstPacket(options);
                if (packet) {
                    return this.createAdjustedPacket(packet, currentSegment, currentTrack);
                }
            }
            currentSegment = await this.segmentedInput.getNextSegment(currentSegment, {
                skipLiveWait: options.skipLiveWait,
            });
            if (!currentSegment) {
                break;
            }
            const nextInput = this.segmentedInput.getInputForSegment(currentSegment);
            const nextTracks = await nextInput.getTracks();
            currentTrack = nextTracks.find(t => (t.type === this.firstInputTrack.type && t.number === this.firstInputTrack.number)) ?? null;
        }
        return null;
    }
    getNextPacket(packet, options) {
        return this._getNextInternal(packet, options, false);
    }
    getNextKeyPacket(packet, options) {
        return this._getNextInternal(packet, options, true);
    }
    async _getNextInternal(packet, options, keyframesOnly) {
        const info = this.packetInfos.get(packet);
        if (!info) {
            throw new Error('Packet was not created from this track.');
        }
        const nextPacket = keyframesOnly
            ? await info.track._backing.getNextKeyPacket(info.sourcePacket, options)
            : await info.track._backing.getNextPacket(info.sourcePacket, options);
        if (nextPacket) {
            return this.createAdjustedPacket(nextPacket, info.segment, info.track);
        }
        let currentSegment = info.segment;
        while (true) {
            const nextSegment = await this.segmentedInput.getNextSegment(currentSegment, {
                skipLiveWait: options.skipLiveWait,
            });
            if (!nextSegment) {
                return null;
            }
            const nextInput = this.segmentedInput.getInputForSegment(nextSegment);
            const nextTracks = await nextInput.getTracks();
            const nextTrack = nextTracks.find(t => t.type === info.track.type && t.number === info.track.number);
            if (!nextTrack) {
                currentSegment = nextSegment;
                continue;
            }
            let packet = await nextTrack._backing.getFirstPacket(options);
            if (packet && keyframesOnly && packet.type !== 'key') {
                packet = await nextTrack._backing.getNextKeyPacket(packet, options);
            }
            if (!packet) {
                // Segments may contain zero packets for a track, so, move on
                currentSegment = nextSegment;
                continue;
            }
            return this.createAdjustedPacket(packet, nextSegment, nextTrack);
        }
    }
    getPacket(timestamp, options) {
        return this._getPacketInternal(timestamp, options, false);
    }
    getKeyPacket(timestamp, options) {
        return this._getPacketInternal(timestamp, options, true);
    }
    async _getPacketInternal(timestamp, options, keyframesOnly) {
        let currentSegment = await this.segmentedInput.getSegmentAt(timestamp, {
            skipLiveWait: options.skipLiveWait,
        });
        // The media may start before the first segment's timestamp
        currentSegment ??= await this.segmentedInput.getFirstSegment({});
        if (!currentSegment) {
            return null;
        }
        await this.hydrate();
        while (currentSegment) {
            const input = this.segmentedInput.getInputForSegment(currentSegment);
            const tracks = await input.getTracks();
            const track = tracks.find(t => (t.type === this.firstInputTrack.type && t.number === this.firstInputTrack.number));
            if (!track) {
                // Search the previous segment
                currentSegment = await this.segmentedInput.getPreviousSegment(currentSegment, {
                    skipLiveWait: options.skipLiveWait,
                });
                continue;
            }
            const mediaOffset = await this.segmentedInput.getMediaOffset(currentSegment, input);
            // If we don't know the segment timestamp offset yet, learn it once from where this segment's media
            // actually lies. If the timestamp is more than a segment's duration away from the segment, the lookup was
            // way off, so redo it with the learned offset instead of walking there segment by segment. Note that it's
            // fine if the result is still off, because we follow it with a correction step that finds the correct
            // packet.
            const firstPacket = this.segmentedInput.learnedSegmentTimestampOffset === null
                ? await track._backing.getFirstPacket({ ...options, metadataOnly: true })
                : null;
            if (firstPacket) {
                const segmentStart = firstPacket.timestamp + mediaOffset;
                this.segmentedInput.learnedSegmentTimestampOffset = segmentStart - currentSegment.timestamp;
                const distance = timestamp - segmentStart;
                if (distance < -currentSegment.duration || distance >= 2 * currentSegment.duration) {
                    const segment = await this.segmentedInput.getSegmentAt(timestamp, {
                        skipLiveWait: options.skipLiveWait,
                    });
                    if (segment !== currentSegment) {
                        currentSegment = segment;
                        continue;
                    }
                }
            }
            const offsetTimestamp = toSegmentTimestamp(timestamp, mediaOffset, await track.getTimeResolution());
            const packet = keyframesOnly
                ? await track._backing.getKeyPacket(offsetTimestamp, options)
                : await track._backing.getPacket(offsetTimestamp, options);
            if (!packet) {
                // Search the previous segment
                currentSegment = await this.segmentedInput.getPreviousSegment(currentSegment, {
                    skipLiveWait: options.skipLiveWait,
                });
                continue;
            }
            // The playlist may claim the segment to be longer than its media actually is, in which case the timestamp
            // can lie in the next segment instead. That's only possible if it lies past this segment's media.
            const lastPacket = keyframesOnly
                ? await track._backing.getPacket(offsetTimestamp, { ...options, metadataOnly: true })
                : packet;
            (0,misc/* assert */.vA)(lastPacket);
            if (offsetTimestamp >= lastPacket.timestamp + lastPacket.duration) {
                const nextSegment = await this.segmentedInput.getNextSegment(currentSegment, {
                    skipLiveWait: options.skipLiveWait,
                });
                if (nextSegment) {
                    const nextInput = this.segmentedInput.getInputForSegment(nextSegment);
                    const nextTracks = await nextInput.getTracks();
                    const nextTrack = nextTracks.find(t => (t.type === this.firstInputTrack.type && t.number === this.firstInputTrack.number));
                    let nextPacket = nextTrack
                        ? await nextTrack._backing.getFirstPacket({ ...options, metadataOnly: true })
                        : null;
                    if (nextPacket && keyframesOnly && nextPacket.type !== 'key') {
                        nextPacket = await nextTrack._backing.getNextKeyPacket(nextPacket, {
                            ...options,
                            metadataOnly: true,
                        });
                    }
                    if (nextPacket) {
                        const nextMediaOffset = await this.segmentedInput.getMediaOffset(nextSegment, nextInput);
                        const nextOffsetTimestamp = toSegmentTimestamp(timestamp, nextMediaOffset, await nextTrack.getTimeResolution());
                        if (nextPacket.timestamp <= nextOffsetTimestamp) {
                            currentSegment = nextSegment;
                            continue;
                        }
                    }
                }
            }
            return this.createAdjustedPacket(packet, currentSegment, track);
        }
        return null;
    }
}
const toSegmentTimestamp = (timestamp, mediaOffset, timeResolution) => {
    // Mirrors the rounding in createAdjustedPacket
    const tick = Math.floor((0,misc/* roundIfAlmostInteger */.aI)(timeResolution * timestamp));
    return (tick - Math.round(timeResolution * mediaOffset)) / timeResolution;
};
class SegmentedInputInputVideoTrackBacking extends SegmentedInputInputTrackBacking {
    getType() {
        return 'video';
    }
    getCodec() {
        return this.delegate(() => this.firstInputTrack._backing.getCodec());
    }
    getCodedWidth() {
        return this.delegate(() => this.firstInputTrack._backing.getCodedWidth());
    }
    getCodedHeight() {
        return this.delegate(() => this.firstInputTrack._backing.getCodedHeight());
    }
    getSquarePixelWidth() {
        return this.delegate(() => this.firstInputTrack._backing.getSquarePixelWidth());
    }
    getSquarePixelHeight() {
        return this.delegate(() => this.firstInputTrack._backing.getSquarePixelHeight());
    }
    getTransformationMatrix() {
        return this.delegate(() => this.firstInputTrack._backing.getTransformationMatrix());
    }
    async getColorSpace() {
        return this.delegate(() => this.firstInputTrack._backing.getColorSpace());
    }
    async canBeTransparent() {
        return this.delegate(() => this.firstInputTrack._backing.canBeTransparent());
    }
    async getDecoderConfig() {
        return this.delegate(() => this.firstInputTrack._backing.getDecoderConfig());
    }
}
class SegmentedInputInputAudioTrackBacking extends SegmentedInputInputTrackBacking {
    getType() {
        return 'audio';
    }
    getCodec() {
        return this.delegate(() => this.firstInputTrack._backing.getCodec());
    }
    getNumberOfChannels() {
        return this.delegate(() => this.firstInputTrack._backing.getNumberOfChannels());
    }
    getSampleRate() {
        return this.delegate(() => this.firstInputTrack._backing.getSampleRate());
    }
    async getDecoderConfig() {
        return this.delegate(() => this.firstInputTrack._backing.getDecoderConfig());
    }
}

// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/source.js
var source = __webpack_require__(7359);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/input-format.js
var input_format = __webpack_require__(554);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/isobmff/isobmff-misc.js
var isobmff_misc = __webpack_require__(64);
// EXTERNAL MODULE: ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/mpeg-ts/mpeg-ts-misc.js
var mpeg_ts_misc = __webpack_require__(6760);
;// ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/hls/hls-segmented-input.js
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
var __addDisposableResource = (undefined && undefined.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (undefined && undefined.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});










const IV_STRING_REGEX = /^0[xX][0-9a-fA-F]+$/;
const BASE64_DATA_URI_REGEX = /^data:.*;base64,/i;
// Way more than any real duration, but small enough to keep all timestamp (and derived sequence number) math finite
const MAX_DURATION = 1e9; // In seconds
class HlsSegmentedInput extends SegmentedInput {
    constructor(demuxer, path, trackDeclarations, lines) {
        super(demuxer.input, path, trackDeclarations);
        this.segments = [];
        this.nextLines = null;
        this.currentUpdateSegmentsPromise = null;
        this.streamHasEnded = false;
        this.neverRemovesSegments = false;
        this.lastSegmentUpdateTime = -Infinity;
        this.refreshInterval = 5; // Reasonable default in case the playlist doesn't specify it
        this.segmentTimestampOffsetPromise = null;
        this.rootPath = path;
        this.demuxer = demuxer;
        this.nextLines = lines;
    }
    runUpdateSegments() {
        return this.currentUpdateSegmentsPromise ??= (async () => {
            try {
                const remainingWaitTimeMs = this.getRemainingWaitTimeMs();
                if (remainingWaitTimeMs > 0) {
                    await (0,misc/* wait */.uk)(remainingWaitTimeMs);
                }
                this.lastSegmentUpdateTime = performance.now();
                await this.updateSegments();
            }
            finally {
                this.currentUpdateSegmentsPromise = null;
            }
        })();
    }
    getRemainingWaitTimeMs() {
        const elapsed = performance.now() - this.lastSegmentUpdateTime;
        const result = Math.max(0, 1000 * this.refreshInterval - elapsed);
        if (result <= 50) {
            // If only a little bit of time is left, don't wait at all; this removes the chance for timing race
            // conditions when running a task every `refreshInterval` seconds
            return 0;
        }
        return result;
    }
    /**
     * Reads and parses the segment info from the playlist file. When called more than one, it updates the existing
     * segments by appending the new ones. Existing segments are never removed.
     */
    async updateSegments() {
        let lines = this.nextLines;
        this.nextLines = null;
        if (!lines) {
            const env_1 = { stack: [], error: void 0, hasError: false };
            try {
                const ref = __addDisposableResource(env_1, await this.demuxer.input._getSourceUncached({ path: this.rootPath, isRoot: false }), false);
                const reader = new src_reader/* Reader */.mP(ref.source);
                // Check the start first, so that we don't read some (potentially huge) file in its entirety that isn't even
                // a playlist
                let headerSlice = reader.requestSliceRange(0, 0, 64);
                if ((0,misc/* isThenable */.Qg)(headerSlice))
                    headerSlice = await headerSlice;
                if (headerSlice) {
                    const header = misc/* textDecoder */.su.decode((0,src_reader/* readBytes */.io)(headerSlice, headerSlice.length));
                    if (!header.trimStart().startsWith('#EXTM3U')) {
                        throw new Error('Invalid M3U8 file; expected first line to be #EXTM3U.');
                    }
                }
                const slice = await reader.requestEntireFile();
                (0,misc/* assert */.vA)(slice);
                lines = (0,src_reader/* readAllLines */.jo)(slice, slice.length, { ignore: hls_misc/* canIgnoreLine */.nf });
                if (ref.source instanceof source/* PathedSource */.QI) {
                    // Copy back the source's path to become aware of potential redirects
                    this.rootPath = ref.source.rootPath;
                }
            }
            catch (e_1) {
                env_1.error = e_1;
                env_1.hasError = true;
            }
            finally {
                __disposeResources(env_1);
            }
        }
        // Only do this if we know no segments yet or if we already had datetime-offset segments
        const offsetTimestampsByDateTime = this.input._formatOptions.hls?.offsetTimestampsByDateTime !== false
            && (this.segments.length === 0 || this.segments[0].unixEpochTimestamp === this.segments[0].timestamp);
        const variables = new hls_misc/* HlsPlaylistVariables */.H$(this.rootPath, this.demuxer.hasMasterPlaylist ? this.demuxer.masterPlaylistVariables : null);
        let headerRead = false;
        let accumulatedTime = 0;
        let accumulatedUnixTime = null;
        let nextSegmentDuration = null;
        let currentKey = null;
        let nextSequenceNumber = 0;
        let nextDiscontinuityNumber = 0;
        let currentFirstSegment = null;
        let currentInitSegment = null;
        let lastByteRangeEnd = null;
        let nextByteRange = null;
        let lastProgramDateTimeSeconds = null;
        // Used for repeated parses where our job it is to only add the new segments
        let prevLastSegment = (0,misc/* last */._g)(this.segments) ?? null;
        const parseByteRange = (content) => {
            const atIndex = content.indexOf('@');
            const length = Number(atIndex === -1 ? content : content.slice(0, atIndex));
            if (!Number.isInteger(length) || length < 0) {
                throw new Error(`Invalid #EXT-X-BYTERANGE length '${content}'.`);
            }
            let offset = null;
            if (atIndex !== -1) {
                offset = Number(content.slice(atIndex + 1));
                if (!Number.isInteger(offset) || offset < 0) {
                    throw new Error(`Invalid #EXT-X-BYTERANGE offset '${content}'.`);
                }
            }
            return { length, offset };
        };
        const setNextSequenceNumber = (number) => {
            nextSequenceNumber = number;
            if (prevLastSegment) {
                (0,misc/* assert */.vA)(prevLastSegment.sequenceNumber !== null);
                if (prevLastSegment.sequenceNumber < number) {
                    // The sequence number has finally exceeded the last sequence number we knew, meaning we can now
                    // continue the segment list from there. Set some data to continue where we left off. Segments that
                    // dropped out of the playlist before we ever saw them still took up time, so estimate it.
                    const elapsed = (number - prevLastSegment.sequenceNumber) * prevLastSegment.duration;
                    accumulatedTime = prevLastSegment.timestamp + elapsed;
                    currentFirstSegment = prevLastSegment.firstSegment ?? prevLastSegment;
                    currentInitSegment = prevLastSegment.initSegment;
                    lastProgramDateTimeSeconds = prevLastSegment.lastProgramDateTimeSeconds;
                    accumulatedUnixTime = prevLastSegment.unixEpochTimestamp !== null
                        ? prevLastSegment.unixEpochTimestamp + elapsed
                        : null;
                    prevLastSegment = null;
                }
            }
        };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!headerRead) {
                if (line !== '#EXTM3U') {
                    throw new Error('Invalid M3U8 file; expected first line to be #EXTM3U.');
                }
                headerRead = true;
                continue;
            }
            if (!line.startsWith('#')) {
                if (!prevLastSegment) {
                    if (nextSegmentDuration === null) {
                        throw new Error('Invalid M3U8 file; a segment must be preceded by an #EXTINF tag.');
                    }
                    let key = currentKey;
                    if (key && key.method === 'AES-128' && !key.iv) {
                        // "the Media Sequence Number is to be used as the IV when decrypting a Media Segment, by
                        // putting its big-endian binary representation into a 16-octet (128-bit) buffer and padding
                        // (on the left) with zeros"
                        const iv = new Uint8Array(aes/* AES_128_BLOCK_SIZE */.ye);
                        const view = (0,misc/* toDataView */.Zc)(iv);
                        view.setUint32(8, Math.floor(nextSequenceNumber / (2 ** 32)));
                        view.setUint32(12, nextSequenceNumber);
                        key = { ...key, iv };
                    }
                    const fullPath = (0,misc/* joinPaths */.HS)(this.rootPath, variables.substitute(line));
                    const location = {
                        path: fullPath,
                        offset: nextByteRange?.offset ?? 0,
                        length: nextByteRange?.length ?? null,
                    };
                    if (currentFirstSegment && currentFirstSegment.discontinuityNumber !== nextDiscontinuityNumber) {
                        // A discontinuity happened in segments that dropped out before we ever saw them
                        currentFirstSegment = null;
                    }
                    const segment = {
                        index: this.segments.length,
                        timestamp: accumulatedTime,
                        unixEpochTimestamp: accumulatedUnixTime,
                        discontinuityNumber: nextDiscontinuityNumber,
                        firstSegment: currentFirstSegment,
                        sequenceNumber: nextSequenceNumber,
                        location,
                        duration: nextSegmentDuration,
                        encryption: key,
                        initSegment: currentInitSegment,
                        lastProgramDateTimeSeconds,
                    };
                    currentFirstSegment ??= segment;
                    accumulatedTime += nextSegmentDuration;
                    if (accumulatedUnixTime !== null) {
                        accumulatedUnixTime += nextSegmentDuration;
                    }
                    this.segments.push(segment);
                }
                else {
                    // We're still seeing segments we already know about
                }
                nextSegmentDuration = null;
                if (nextByteRange === null) {
                    lastByteRangeEnd = null;
                }
                else {
                    nextByteRange = null;
                }
                setNextSequenceNumber(nextSequenceNumber + 1);
            }
            if (line.startsWith(hls_misc/* TAG_EXTINF */.e9)) {
                if (prevLastSegment) {
                    continue;
                }
                const extinfContent = line.slice(hls_misc/* TAG_EXTINF */.e9.length);
                const commaIndex = extinfContent.indexOf(',');
                const durationStr = commaIndex === -1 ? extinfContent : extinfContent.slice(0, commaIndex);
                const duration = Number(durationStr);
                if (!Number.isFinite(duration) || duration < 0 || duration > MAX_DURATION) {
                    throw new Error(`Invalid #EXTINF tag duration '${durationStr}'.`);
                }
                nextSegmentDuration = duration;
            }
            else if (line.startsWith(hls_misc/* TAG_DEFINE */.Bp)) {
                variables.define(line.slice(hls_misc/* TAG_DEFINE */.Bp.length));
            }
            else if (line.startsWith(hls_misc/* TAG_MAP */.sA)) {
                const attributes = new hls_misc/* AttributeList */.Hw(line.slice(hls_misc/* TAG_MAP */.sA.length), variables);
                const uri = attributes.get('uri');
                if (!uri) {
                    throw new Error('Invalid #EXT-X-MAP tag; missing URI attribute.');
                }
                const byteRange = attributes.get('byterange');
                let parsedByteRange = null;
                if (byteRange !== null) {
                    parsedByteRange = parseByteRange(byteRange);
                }
                if (parsedByteRange && parsedByteRange.offset === null) {
                    throw new Error('Invalid #EXT-X-MAP tag; BYTERANGE attribute must have a specified offset.');
                }
                if (!prevLastSegment) {
                    const fullPath = (0,misc/* joinPaths */.HS)(this.rootPath, uri);
                    const location = {
                        path: fullPath,
                        offset: parsedByteRange?.offset ?? 0,
                        length: parsedByteRange?.length ?? null,
                    };
                    if (currentKey?.method === 'AES-128' && !currentKey.iv) {
                        // Required by the spec
                        throw new Error('IV attribute must be set on #EXT-X-KEY tag preceding the #EXT-X-MAP tag.');
                    }
                    const segment = {
                        index: -1,
                        timestamp: accumulatedTime,
                        unixEpochTimestamp: accumulatedUnixTime,
                        discontinuityNumber: nextDiscontinuityNumber,
                        firstSegment: null,
                        sequenceNumber: null,
                        location,
                        duration: 0,
                        encryption: currentKey,
                        initSegment: null,
                        lastProgramDateTimeSeconds,
                    };
                    // Accumulated time and sequence number are not updated in this case
                    currentInitSegment = segment;
                }
                else {
                    // We're still seeing segments we already know about
                }
            }
            else if (line.startsWith(hls_misc/* TAG_KEY */.L2)) {
                const attributes = new hls_misc/* AttributeList */.Hw(line.slice(hls_misc/* TAG_KEY */.L2.length), variables);
                const method = attributes.get('method');
                if (method === 'NONE') {
                    currentKey = null;
                }
                else if (method === 'AES-128') {
                    const uri = attributes.get('uri');
                    if (!uri) {
                        throw new Error('Invalid #EXT-X-KEY: AES-128 requires a URI attribute.');
                    }
                    let iv = null;
                    const ivString = attributes.get('iv');
                    if (ivString) {
                        if (!IV_STRING_REGEX.test(ivString)) {
                            throw new Error(`Unsupported IV format '${ivString}'.`);
                        }
                        let hex = ivString.slice(2);
                        hex = hex.padStart(2 * aes/* AES_128_BLOCK_SIZE */.ye, '0');
                        hex = hex.slice(-2 * aes/* AES_128_BLOCK_SIZE */.ye);
                        iv = new Uint8Array(aes/* AES_128_BLOCK_SIZE */.ye);
                        for (let i = 0; i < aes/* AES_128_BLOCK_SIZE */.ye; i++) {
                            const startIndex = 2 * i;
                            iv[i] = parseInt(hex.slice(startIndex, startIndex + 2), 16);
                        }
                    }
                    const keyFormat = attributes.get('keyformat') ?? 'identity';
                    if (keyFormat !== 'identity') {
                        throw new Error('For AES-128 encryption, only the \'identity\' KEYFORMAT is currently supported. If you'
                            + ' think other formats should be supported, please raise an issue.');
                    }
                    currentKey = {
                        method: 'AES-128',
                        keyUri: (0,misc/* joinPaths */.HS)(this.rootPath, uri),
                        iv,
                        keyFormat,
                    };
                }
                else if (method === 'SAMPLE-AES' || method === 'SAMPLE-AES-CTR') {
                    const uri = attributes.get('uri');
                    if (!uri) {
                        throw new Error(`Invalid #EXT-X-KEY: ${method} requires a URI attribute.`);
                    }
                    const keyFormat = attributes.get('keyformat') ?? 'identity';
                    if (keyFormat === 'identity') {
                        throw new Error('For SAMPLE-AES and SAMPLE-AES-CTR encryption, the \'identity\' KEYFORMAT is not'
                            + ' supported. If you think this format should be supported, please raise an issue.');
                    }
                    let psshBox = null;
                    if (BASE64_DATA_URI_REGEX.test(uri)) {
                        const commaIndex = uri.indexOf(',');
                        const bytes = (0,misc/* base64ToBytes */.Kp)(uri.slice(commaIndex + 1));
                        if (bytes.length >= 8
                            && bytes[4] === 0x70
                            && bytes[5] === 0x73
                            && bytes[6] === 0x73
                            && bytes[7] === 0x68) {
                            const size = (0,misc/* toDataView */.Zc)(bytes).getUint32(0);
                            psshBox = (0,isobmff_misc/* parsePsshBoxContents */.j1)(bytes.subarray(8, Math.min(size, bytes.length)));
                        }
                    }
                    currentKey = {
                        method,
                        psshBox,
                    };
                }
                else {
                    throw new Error(`Unsupported encryption method '${method}'. If you think this method should be supported,`
                        + ` please raise an issue.`);
                }
            }
            else if (line.startsWith(hls_misc/* TAG_MEDIA_SEQUENCE */._2)) {
                const value = line.slice(hls_misc/* TAG_MEDIA_SEQUENCE */._2.length);
                const number = Number(value);
                if (!Number.isSafeInteger(number) || number < 0) {
                    throw new Error(`Invalid EXT-X-MEDIA-SEQUENCE value '${value}'.`);
                }
                setNextSequenceNumber(number);
            }
            else if (line.startsWith(hls_misc/* TAG_BYTERANGE */.v6)) {
                const parsed = parseByteRange(line.slice(hls_misc/* TAG_BYTERANGE */.v6.length));
                if (parsed.offset === null) {
                    if (lastByteRangeEnd === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-BYTERANGE without offset requires a previous byte range.');
                    }
                    parsed.offset = lastByteRangeEnd;
                }
                nextByteRange = parsed;
                lastByteRangeEnd = parsed.offset + parsed.length;
            }
            else if (line.startsWith(hls_misc/* TAG_PROGRAM_DATE_TIME */.bW)) {
                if (prevLastSegment) {
                    // No need to spend effort parsing dates if we're gonna discard it anyway. Also would be wrong to do
                    // the segment shifting!
                    continue;
                }
                const dateTime = line.slice(hls_misc/* TAG_PROGRAM_DATE_TIME */.bW.length);
                const dateTimeMs = Date.parse(dateTime);
                if (!Number.isFinite(dateTimeMs)) {
                    continue;
                }
                const dateTimeSeconds = dateTimeMs / 1000;
                if (lastProgramDateTimeSeconds === dateTimeSeconds) {
                    continue;
                }
                if (lastProgramDateTimeSeconds === null && this.segments.length > 0) {
                    // "If the first EXT-X-PROGRAM-DATE-TIME tag in a Playlist appears after
                    // one or more Media Segment URIs, the client SHOULD extrapolate
                    // backward from that tag (using EXTINF durations and/or media
                    // timestamps) to associate dates with those segments."
                    const offset = dateTimeSeconds - accumulatedTime;
                    for (const segment of this.segments) {
                        segment.unixEpochTimestamp = segment.timestamp + offset;
                        if (offsetTimestampsByDateTime) {
                            segment.timestamp = segment.unixEpochTimestamp;
                        }
                    }
                }
                lastProgramDateTimeSeconds = dateTimeSeconds;
                accumulatedUnixTime = dateTimeSeconds;
                if (offsetTimestampsByDateTime) {
                    accumulatedTime = dateTimeSeconds; // Snap the accumulated time into Unix space
                }
            }
            else if (line === hls_misc/* TAG_DISCONTINUITY */.i$) {
                currentFirstSegment = null;
                // Counted even for known segments since the discontinuity number is absolute, derived from the
                // playlist's discontinuity sequence
                nextDiscontinuityNumber++;
                // Note: the init segment is not reset; the #EXT-X-MAP statement simply lasts until the next
                // #EXT-X-MAP statement.
            }
            else if (line.startsWith(hls_misc/* TAG_DISCONTINUITY_SEQUENCE */.gS)) {
                const value = line.slice(hls_misc/* TAG_DISCONTINUITY_SEQUENCE */.gS.length);
                const number = Number(value);
                if (!Number.isSafeInteger(number) || number < 0) {
                    throw new Error(`Invalid EXT-X-DISCONTINUITY-SEQUENCE value '${value}'.`);
                }
                nextDiscontinuityNumber = number;
            }
            else if (line.startsWith(hls_misc/* TAG_TARGETDURATION */.xe)) {
                const value = line.slice(hls_misc/* TAG_TARGETDURATION */.xe.length);
                const duration = Number(value);
                if (!Number.isFinite(duration) || duration < 0 || duration > MAX_DURATION) {
                    throw new Error(`Invalid EXT-X-TARGETDURATION value '${value}'.`);
                }
                this.refreshInterval = (0,misc/* clamp */.qE)(duration, 0.5, 3600); // Clamped for safety
            }
            else if (line === hls_misc/* TAG_I_FRAMES_ONLY */.DT) {
                this.hasOnlyKeyPackets = true;
            }
            else if (line === hls_misc/* TAG_ENDLIST */.dY) {
                this.streamHasEnded = true;
                break; // No need to keep reading after this
            }
            else if (line.startsWith(hls_misc/* TAG_PLAYLIST_TYPE */.zA)) {
                const type = line.slice(hls_misc/* TAG_PLAYLIST_TYPE */.zA.length).toLowerCase();
                if (type === 'vod') {
                    // A VOD playlist cannot be updated per spec so we can be sure the stream has ended
                    this.streamHasEnded = true;
                }
                if (type === 'vod' || type === 'event') {
                    // Per spec, neither can have segments removed
                    this.neverRemovesSegments = true;
                }
            }
        }
        if (!headerRead) {
            throw new Error('Invalid M3U8 file; no #EXTM3U header.');
        }
    }
    async getFirstSegment() {
        if (this.segments.length === 0 && !this.streamHasEnded) {
            await this.runUpdateSegments();
        }
        return this.segments[0] ?? null;
    }
    async getSegmentAt(timestamp, options) {
        if (this.segments.length === 0
            && !this.streamHasEnded
            && !(options.skipLiveWait && this.getRemainingWaitTimeMs() > 0)) {
            await this.runUpdateSegments();
        }
        const playlistTimestamp = timestamp - (this.learnedSegmentTimestampOffset ?? 0);
        // If we're skipping the live wait BUT there's no wait time, we're actually not lazy for the first iteration
        let isLazy = !!options.skipLiveWait && this.getRemainingWaitTimeMs() > 0;
        while (true) {
            const index = (0,misc/* binarySearchLessOrEqual */.eE)(this.segments, playlistTimestamp, x => x.timestamp);
            if (index === -1) {
                return null;
            }
            if (index < this.segments.length - 1 || this.streamHasEnded || isLazy) {
                return this.segments[index];
            }
            const segment = this.segments[index];
            if (playlistTimestamp < segment.timestamp + segment.duration) {
                return segment;
            }
            await this.runUpdateSegments();
            if (options.skipLiveWait) {
                isLazy = true; // Definitely lazy in the next iteration
            }
        }
    }
    async getNextSegment(segment, options) {
        const index = segment.index;
        (0,misc/* assert */.vA)(index !== -1);
        const nextIndex = index + 1;
        // If we're skipping the live wait BUT there's no wait time, we're actually not lazy for the first iteration
        let isLazy = !!options.skipLiveWait && this.getRemainingWaitTimeMs() > 0;
        while (true) {
            if (nextIndex < this.segments.length) {
                return this.segments[nextIndex];
            }
            if (this.streamHasEnded || isLazy) {
                return null;
            }
            await this.runUpdateSegments();
            if (options.skipLiveWait) {
                isLazy = true; // Definitely lazy in the next iteration
            }
        }
    }
    async getPreviousSegment(segment) {
        const index = segment.index;
        (0,misc/* assert */.vA)(index !== -1);
        return this.segments[index - 1] ?? null;
    }
    getInputForSegment(segment) {
        const hlsSegment = segment;
        const cacheEntry = this.inputCache.find(x => x.segment === hlsSegment);
        if (cacheEntry) {
            cacheEntry.age = this.nextInputCacheAge++;
            return cacheEntry.input;
        }
        let initInput = null;
        if (hlsSegment.initSegment || hlsSegment.firstSegment) {
            initInput = this.getInputForSegment((hlsSegment.initSegment ?? hlsSegment.firstSegment));
        }
        const formatOptions = {
            ...this.input._formatOptions,
            isobmff: {
                ...this.input._formatOptions.isobmff,
                // Intercept calls to resolveKeyId to inject our psshBox knowledge into it
                resolveKeyId: this.input._formatOptions.isobmff?.resolveKeyId && ((options) => {
                    if (!hlsSegment.encryption
                        || !(hlsSegment.encryption.method === 'SAMPLE-AES'
                            || hlsSegment.encryption.method === 'SAMPLE-AES-CTR')
                        || !hlsSegment.encryption.psshBox) {
                        return this.input._formatOptions.isobmff.resolveKeyId(options);
                    }
                    let psshBoxes = options.psshBoxes;
                    const { psshBox } = hlsSegment.encryption;
                    if ((psshBox.keyIds === null || psshBox.keyIds.includes(options.keyId))
                        && !psshBoxes.some(x => (0,isobmff_misc/* psshBoxesAreEqual */.MG)(x, psshBox))) {
                        psshBoxes = [...psshBoxes, psshBox];
                    }
                    return this.input._formatOptions.isobmff.resolveKeyId({ ...options, psshBoxes });
                }),
            },
        };
        const input = new src_input/* Input */.pd({
            source: new source/* CustomPathedSource */.r3(hlsSegment.location.path, async (request) => {
                (0,misc/* assert */.vA)(request.isRoot); // Shouldn't fail since we don't allow recursive HLS
                const proxiedRequest = {
                    ...request,
                    isRoot: false,
                };
                let ref;
                const needsSlice = hlsSegment.location.offset > 0 || hlsSegment.location.length !== null;
                if (!hlsSegment.encryption
                    || hlsSegment.encryption.method === 'SAMPLE-AES'
                    || hlsSegment.encryption.method === 'SAMPLE-AES-CTR') {
                    ref = await this.input._getSourceCached(proxiedRequest);
                    if (needsSlice) {
                        const slice = ref.source.slice(hlsSegment.location.offset, hlsSegment.location.length ?? undefined);
                        const sliceRef = slice.ref();
                        ref.free();
                        ref = sliceRef;
                    }
                }
                else if (hlsSegment.encryption.method === 'AES-128') {
                    const encryption = hlsSegment.encryption;
                    (0,misc/* assert */.vA)(encryption.iv);
                    let ciphertextRef = await this.input._getSourceCached(proxiedRequest);
                    if (needsSlice) {
                        // Slice before decrypting
                        const slice = ciphertextRef.source.slice(hlsSegment.location.offset, hlsSegment.location.length ?? undefined);
                        const sliceRef = slice.ref();
                        ciphertextRef.free();
                        ciphertextRef = sliceRef;
                    }
                    const ciphertextReader = new src_reader/* Reader */.mP(ciphertextRef.source);
                    const stream = (0,aes/* createAes128CbcDecryptStream */.U4)(ciphertextReader, async () => {
                        const env_2 = { stack: [], error: void 0, hasError: false };
                        try {
                            const keyRef = __addDisposableResource(env_2, await this.input._getSourceCached({ path: encryption.keyUri, isRoot: false }, src_input/* ENCRYPTION_KEY_CACHE_GROUP */.Ng), false);
                            const keyReader = new src_reader/* Reader */.mP(keyRef.source);
                            const keySlice = await keyReader.requestSlice(0, aes/* AES_128_BLOCK_SIZE */.ye);
                            if (!keySlice) {
                                throw new Error('Invalid AES-128 key; expected at least 16 bytes of data.');
                            }
                            const key = (0,src_reader/* readBytes */.io)(keySlice, aes/* AES_128_BLOCK_SIZE */.ye);
                            return { key, iv: encryption.iv };
                        }
                        catch (e_2) {
                            env_2.error = e_2;
                            env_2.hasError = true;
                        }
                        finally {
                            __disposeResources(env_2);
                        }
                    }, () => {
                        ciphertextRef.free();
                    });
                    ref = new source/* ReadableStreamSource */.m6(stream).ref();
                }
                else {
                    (0,misc/* assert */.vA)(false);
                }
                return ref;
            }),
            // Do not allow recursive HLS. Cool on paper, but allows for nasty infinite-depth request trees.
            formats: this.input._formats.filter(x => !(x instanceof input_format/* HlsInputFormat */.rp)),
            initInput: initInput ?? undefined,
            formatOptions,
        });
        input._onFormatDetermined = (format) => {
            if ((hlsSegment.encryption?.method === 'SAMPLE-AES' || hlsSegment.encryption?.method === 'SAMPLE-AES-CTR')
                && !format._isIsobmff) {
                // These methods can also be used for formats such as MPEG-TS
                // eslint-disable-next-line @stylistic/max-len
                // (see https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/HLS_Sample_Encryption/Encryption/Encryption.html)
                // but we don't support them there yet, so instead of silently decrypting nothing, we throw an error.
                throw new Error('The SAMPLE-AES and SAMPLE-AES-CTR encryption methods are currently only supported for'
                    + ' ISOBMFF files.');
            }
        };
        this.inputCache.push({
            segment: hlsSegment,
            input,
            age: this.nextInputCacheAge++,
        });
        const MAX_INPUT_CACHE_SIZE = 4;
        if (this.inputCache.length > MAX_INPUT_CACHE_SIZE) {
            const minAgeIndex = (0,misc/* arrayArgmin */.Yg)(this.inputCache, x => x.age);
            (0,misc/* assert */.vA)(minAgeIndex !== -1);
            this.inputCache.splice(minAgeIndex, 1);
            // DON'T dispose here; the Input might still be used! The source disposal will happen with GC logic
        }
        return input;
    }
    async getLiveRefreshInterval() {
        if (!this.streamHasEnded && this.getRemainingWaitTimeMs() === 0) {
            await this.runUpdateSegments();
        }
        return this.streamHasEnded ? null : this.refreshInterval;
    }
    getMediaOffsetForDiscontinuity(discontinuityNumber) {
        return this.demuxer.getMediaOffsetForDiscontinuity(discontinuityNumber);
    }
    getFirstSegmentTimestampOffset() {
        return this.segmentTimestampOffsetPromise ??= (async () => {
            const firstSegment = await this.getFirstSegment();
            (0,misc/* assert */.vA)(firstSegment);
            const referenceSegmentedInput = this.demuxer.getReferenceSegmentedInput();
            if (this === referenceSegmentedInput) {
                return 0;
            }
            // An offset of 0 is only safe (= close enough) if we start at the same point as the reference: either both
            // of us list all segments since the presentation's start, or both of us are on date-time-based timelines
            const referenceFirstSegment = await referenceSegmentedInput.getFirstSegment();
            if (referenceFirstSegment
                && ((this.listsAllSegments() && referenceSegmentedInput.listsAllSegments())
                    || (firstSegment.unixEpochTimestamp === firstSegment.timestamp
                        && referenceFirstSegment.unixEpochTimestamp === referenceFirstSegment.timestamp))) {
                return 0;
            }
            // Otherwise, we must fetch the actual media timestamp of the first segment to properly deduce the offset
            // that we need
            const input = this.getInputForSegment(firstSegment);
            if (await this.getRawTimestampOffset(input) === null) {
                return 0;
            }
            const firstTimestamp = await getReferenceFirstTimestamp(input);
            if (firstTimestamp === null) {
                throw new Error('The playlist\'s first segment contains no media.');
            }
            const mediaOffset = await this.getMediaOffset(firstSegment, input);
            const offset = firstTimestamp + mediaOffset - firstSegment.timestamp;
            // Set it if it isn't already
            this.learnedSegmentTimestampOffset ??= offset;
            return offset;
        })();
    }
    listsAllSegments() {
        return this.segments[0].sequenceNumber === 0 || this.neverRemovesSegments;
    }
    async getRawTimestampOffset(input) {
        const format = await input.getFormat();
        if (format.supportsTimestampedMediaData) {
            return 0;
        }
        // Packed audio has the timestamp of its first sample in an ID3 PRIV frame (RFC 8216, Section 3.4)
        const tags = await input.getMetadataTags();
        const priv = tags.raw?.['PRIV'];
        for (const frame of (0,misc/* toArray */.$r)(priv)) {
            if (!(frame instanceof Uint8Array)
                || frame.length !== hls_misc/* TIMESTAMP_PRIV_OWNER */.$j.length + 1 + 8
                || misc/* textDecoder */.su.decode(frame.subarray(0, hls_misc/* TIMESTAMP_PRIV_OWNER */.$j.length)) !== hls_misc/* TIMESTAMP_PRIV_OWNER */.$j
                || frame[hls_misc/* TIMESTAMP_PRIV_OWNER */.$j.length] !== 0) {
                continue;
            }
            // A 33-bit MPEG-TS timestamp but stored as a big-endian 64-bit number
            const view = (0,misc/* toDataView */.Zc)(frame);
            const timestampHigh = view.getUint32(hls_misc/* TIMESTAMP_PRIV_OWNER */.$j.length + 1);
            const timestampLow = view.getUint32(hls_misc/* TIMESTAMP_PRIV_OWNER */.$j.length + 5);
            if (timestampHigh > 1) {
                continue;
            }
            const timestamp = 2 ** 32 * timestampHigh + timestampLow;
            const privTimestamp = (0,mpeg_ts_misc/* normalizeWrappedTimestamp */.hD)(timestamp, (0,mpeg_ts_misc/* createTimestampWrapInfo */.dV)(timestamp))
                / mpeg_ts_misc/* MPEG_TS_TIMESCALE */.cC;
            // The PRIV timestamp is that of the first packet
            return privTimestamp - await input.getFirstTimestamp();
        }
        return null;
    }
    getTimestampWrapPeriod() {
        return mpeg_ts_misc/* TIMESTAMP_MODULUS */.Tx / mpeg_ts_misc/* MPEG_TS_TIMESCALE */.cC;
    }
}

;// ../../node_modules/.bun/mediabunny@1.66.0/node_modules/mediabunny/dist/modules/src/hls/hls-demuxer.js
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */









const MAX_VARIANT_STREAMS = 256;
const MAX_MEDIA_TAGS = 256;
class HlsDemuxer extends demuxer/* Demuxer */.B {
    constructor(input) {
        super(input);
        this.metadataPromise = null;
        this.trackBackings = null;
        this.internalTracks = null;
        this.segmentedInputs = [];
        this.hasMasterPlaylist = true;
        this.masterPlaylistVariables = null;
        this.mediaOffsets = new Map();
    }
    readMetadata() {
        return this.metadataPromise ??= (async () => {
            (0,misc/* assert */.vA)(this.input._rootSource instanceof source/* PathedSource */.QI);
            const slice = await this.input._reader.requestEntireFile();
            (0,misc/* assert */.vA)(slice);
            const lines = (0,src_reader/* readAllLines */.jo)(slice, slice.length, { ignore: hls_misc/* canIgnoreLine */.nf });
            // Important: get the root path AFTER reading data to get the final root path, possibly affected by
            // redirects. Any follow requests should be related to the redirected path, not the original one.
            const { rootPath } = this.input._rootSource;
            const variables = new hls_misc/* HlsPlaylistVariables */.H$(rootPath, null);
            const variantStreams = [];
            const mediaTags = [];
            // Let's first iterate through the entire file, collecting all variant streams and media tags
            for (let i = 1; i < lines.length; i++) {
                const line = lines[i];
                if (line.startsWith(hls_misc/* TAG_DEFINE */.Bp)) {
                    variables.define(line.slice(hls_misc/* TAG_DEFINE */.Bp.length));
                }
                else if (line.startsWith(hls_misc/* TAG_STREAM_INF */.c$)) {
                    const streamInfLineNumber = i;
                    let playlistPath = lines[++i];
                    if (playlistPath === undefined) {
                        throw new Error('Incorrect M3U8 file; a line must follow the #EXT-X-STREAM-INF tag.');
                    }
                    playlistPath = variables.substitute(playlistPath);
                    const fullPath = (0,misc/* joinPaths */.HS)(rootPath, playlistPath);
                    const attributes = new hls_misc/* AttributeList */.Hw(line.slice(hls_misc/* TAG_STREAM_INF */.c$.length), variables);
                    const bandwidth = attributes.getAsNumber('bandwidth');
                    if (bandwidth === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-STREAM-INF tag requires a BANDWIDTH attribute with a valid'
                            + ' numerical value.');
                    }
                    variantStreams.push({
                        fullPath,
                        attributes,
                        lineNumber: streamInfLineNumber,
                        hasOnlyKeyPackets: false,
                    });
                }
                else if (line.startsWith(hls_misc/* TAG_I_FRAME_STREAM_INF */.g4)) {
                    const attributes = new hls_misc/* AttributeList */.Hw(line.slice(hls_misc/* TAG_I_FRAME_STREAM_INF */.g4.length), variables);
                    const playlistPath = attributes.get('uri');
                    if (playlistPath === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-I-FRAME-STREAM-INF tag requires a URI attribute.');
                    }
                    const bandwidth = attributes.getAsNumber('bandwidth');
                    if (bandwidth === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-I-FRAME-STREAM-INF tag requires a BANDWIDTH attribute with a'
                            + ' valid numerical value.');
                    }
                    const fullPath = (0,misc/* joinPaths */.HS)(rootPath, playlistPath);
                    variantStreams.push({
                        fullPath,
                        attributes,
                        lineNumber: i,
                        hasOnlyKeyPackets: true,
                    });
                }
                else if (line.startsWith(hls_misc/* TAG_MEDIA */.EF)) {
                    const attributes = new hls_misc/* AttributeList */.Hw(line.slice(hls_misc/* TAG_MEDIA */.EF.length), variables);
                    const type = attributes.get('type');
                    if (type === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-MEDIA tag requires a TYPE attribute.');
                    }
                    const groupId = attributes.get('group-id');
                    if (groupId === null) {
                        throw new Error('Invalid M3U8 file; #EXT-X-MEDIA tag requires a GROUP-ID attribute.');
                    }
                    let fullPath = null;
                    const uri = attributes.get('uri');
                    if (uri !== null) {
                        fullPath = (0,misc/* joinPaths */.HS)(rootPath, uri);
                    }
                    mediaTags.push({ fullPath, attributes, lineNumber: i });
                }
                else if (line.startsWith(hls_misc/* TAG_EXTINF */.e9)) {
                    // This is a media playlist, not a master playlist
                    const segmentedInput = new HlsSegmentedInput(this, rootPath, null, lines);
                    this.segmentedInputs = [segmentedInput];
                    this.hasMasterPlaylist = false;
                    this.trackBackings = await segmentedInput.getTrackBackings();
                    return;
                }
            }
            if (variantStreams.length > MAX_VARIANT_STREAMS || mediaTags.length > MAX_MEDIA_TAGS) {
                throw new Error('Unsupported M3U8 file; too many variant streams or media tags.');
            }
            this.masterPlaylistVariables = variables;
            // Now, let's process & resolve all variant streams in parallel, mapping each of them to tracks.
            const internalTracksByVariant = await Promise.all(variantStreams.map(async (variantStream, i) => {
                const result = [];
                const codecsList = variantStream.attributes.get('codecs');
                let codecStrings;
                if (codecsList) {
                    codecStrings = codecsList.split(',').map(x => x.trim());
                }
                else {
                    // No codecs were specified, we need to read the underlying media data
                    const segmentedInput = this.getSegmentedInputForPath(variantStream.fullPath);
                    const trackBackings = await segmentedInput.getTrackBackings();
                    const tracksWithCodec = await Promise.all(trackBackings.map(async (t) => ({ track: t, codec: await t.getCodec() })));
                    codecStrings = await Promise.all(tracksWithCodec
                        .filter(x => x.codec !== null)
                        .map(x => x.track.getDecoderConfig().then(x => x.codec)));
                }
                const videoGroupId = variantStream.attributes.get('video');
                const audioGroupId = variantStream.attributes.get('audio');
                const containsVideoCodecs = codecStrings.some(x => src_codec/* VIDEO_CODECS */.WN.includes((0,src_codec/* inferCodecFromCodecString */.oU)(x)));
                const containsAudioCodecs = codecStrings.some(x => src_codec/* AUDIO_CODECS */.PP.includes((0,src_codec/* inferCodecFromCodecString */.oU)(x)));
                if (videoGroupId !== null && !containsVideoCodecs) {
                    // A video group is linked but no video codec is listed, sigh. Let's resolve the video codec.
                    // We only need to look at the first matching tag, since all tags are required to have the same
                    // codec anyway
                    const matchingVideoMediaTag = mediaTags.find((mediaTag) => {
                        const groupId = mediaTag.attributes.get('group-id');
                        const type = mediaTag.attributes.get('type');
                        return groupId === videoGroupId && type.toLowerCase() === 'video';
                    });
                    outer: if (matchingVideoMediaTag) {
                        const uri = matchingVideoMediaTag.attributes.get('uri');
                        if (uri === null) {
                            break outer;
                        }
                        const fullPath = (0,misc/* joinPaths */.HS)(rootPath, uri);
                        const segmentedInput = this.getSegmentedInputForPath(fullPath);
                        const trackBackings = await segmentedInput.getTrackBackings();
                        const videoTrack = trackBackings.find(x => x.getType() === 'video');
                        if (!videoTrack || (await videoTrack.getCodec()) === null) {
                            break outer;
                        }
                        const additionalCodecString = await videoTrack.getDecoderConfig().then(x => x?.codec ?? null);
                        (0,misc/* assert */.vA)(additionalCodecString !== null);
                        codecStrings.push(additionalCodecString);
                    }
                }
                if (audioGroupId !== null && !containsAudioCodecs) {
                    // An audio group is linked but no audio codec is listed, sigh. Let's resolve the audio codec.
                    // We only need to look at the first matching tag, since all tags are required to have the same
                    // codec anyway
                    const matchingAudioMediaTag = mediaTags.find((tag) => {
                        const groupId = tag.attributes.get('group-id');
                        const type = tag.attributes.get('type');
                        return groupId === audioGroupId && type.toLowerCase() === 'audio';
                    });
                    outer: if (matchingAudioMediaTag) {
                        const uri = matchingAudioMediaTag.attributes.get('uri');
                        if (uri === null) {
                            break outer;
                        }
                        const fullPath = (0,misc/* joinPaths */.HS)(rootPath, uri);
                        const segmentedInput = this.getSegmentedInputForPath(fullPath);
                        const trackBackings = await segmentedInput.getTrackBackings();
                        const audioTrack = trackBackings.find(x => x.getType() === 'audio');
                        if (!audioTrack || (await audioTrack.getCodec()) === null) {
                            break outer;
                        }
                        const additionalCodecString = await audioTrack.getDecoderConfig().then(x => x?.codec ?? null);
                        (0,misc/* assert */.vA)(additionalCodecString !== null);
                        codecStrings.push(additionalCodecString);
                    }
                }
                // Unique that shit
                codecStrings = [...new Set(codecStrings)];
                const bandwidth = variantStream.attributes.getAsNumber('bandwidth');
                (0,misc/* assert */.vA)(bandwidth !== null);
                const averageBandwidth = variantStream.attributes.getAsNumber('average-bandwidth');
                const name = variantStream.attributes.get('name');
                // CODECS lists every codec of any rendition in a group, so it says which codecs there are, but not
                // which rendition has which. As long as they're all the same codec, that's fine; otherwise, we need to
                // look at each rendition's media.
                const resolveCodec = async (typeCodecStrings, fullPath, type) => {
                    const codecs = new Set(typeCodecStrings.map(x => (0,src_codec/* inferCodecFromCodecString */.oU)(x)));
                    if (codecs.size === 1) {
                        const [codec] = codecs;
                        (0,misc/* assert */.vA)(codec);
                        return {
                            codec,
                            // With several strings for the same codec, we can't tell which one belongs to this track
                            fullCodecString: typeCodecStrings.length === 1 ? typeCodecStrings[0] : null,
                        };
                    }
                    const segmentedInput = this.getSegmentedInputForPath(fullPath);
                    const trackBackings = (await segmentedInput.getTrackBackings()).filter(x => x.getType() === type);
                    if (trackBackings.length !== 1) {
                        throw new Error(`Unsupported M3U8 file; a variant stream lists several ${type} codecs, but its media`
                            + ` doesn't contain exactly one ${type} track.`);
                    }
                    const codec = await trackBackings[0].getCodec();
                    if (codec === null) {
                        return null;
                    }
                    const decoderConfig = await trackBackings[0].getDecoderConfig();
                    (0,misc/* assert */.vA)(decoderConfig);
                    return {
                        codec,
                        fullCodecString: decoderConfig.codec,
                    };
                };
                const videoCodecStrings = codecStrings.filter(x => src_codec/* VIDEO_CODECS */.WN.includes((0,src_codec/* inferCodecFromCodecString */.oU)(x)));
                const audioCodecStrings = codecStrings.filter(x => src_codec/* AUDIO_CODECS */.PP.includes((0,src_codec/* inferCodecFromCodecString */.oU)(x)));
                // Each type's tracks get resolved at its first codec string, keeping the order of CODECS
                for (const codecString of codecStrings) {
                    if (codecString === videoCodecStrings[0]) {
                        const referencedVideoMediaTags = mediaTags.filter(mediaTag => (mediaTag.attributes.get('group-id') === videoGroupId
                            && mediaTag.attributes.get('type').toLowerCase() === 'video'));
                        if (referencedVideoMediaTags.length === 0) {
                            const resolution = variantStream.attributes.get('resolution');
                            let width = null;
                            let height = null;
                            if (resolution) {
                                const match = resolution.match(/^(\d+)x(\d+)$/);
                                if (match) {
                                    width = Number(match[1]);
                                    height = Number(match[2]);
                                }
                            }
                            const resolvedCodec = await resolveCodec(videoCodecStrings, variantStream.fullPath, 'video');
                            if (resolvedCodec) {
                                result.push({
                                    demuxer: this,
                                    backingTrack: null,
                                    default: true,
                                    autoselect: true,
                                    languageCode: misc/* UNDETERMINED_LANGUAGE */.IR,
                                    lineNumber: variantStream.lineNumber,
                                    fullPath: variantStream.fullPath,
                                    codec: resolvedCodec.codec,
                                    fullCodecString: resolvedCodec.fullCodecString,
                                    pairingMask: 1n << BigInt(i),
                                    peakBitrate: bandwidth,
                                    averageBitrate: averageBandwidth,
                                    name,
                                    hasOnlyKeyPackets: variantStream.hasOnlyKeyPackets,
                                    info: {
                                        type: 'video',
                                        width,
                                        height,
                                    },
                                });
                            }
                        }
                        else {
                            const resolvedCodecs = await Promise.all(referencedVideoMediaTags.map(mediaTag => resolveCodec(videoCodecStrings, mediaTag.fullPath ?? variantStream.fullPath, 'video')));
                            for (let j = 0; j < referencedVideoMediaTags.length; j++) {
                                const mediaTag = referencedVideoMediaTags[j];
                                const resolvedCodec = resolvedCodecs[j];
                                if (!resolvedCodec) {
                                    continue;
                                }
                                const resolution = mediaTag.attributes.get('resolution')
                                    ?? variantStream.attributes.get('resolution');
                                let width = null;
                                let height = null;
                                if (resolution) {
                                    const match = resolution.match(/^(\d+)x(\d+)$/);
                                    if (match) {
                                        width = Number(match[1]);
                                        height = Number(match[2]);
                                    }
                                }
                                result.push({
                                    demuxer: this,
                                    backingTrack: null,
                                    default: getMediaTagDefault(mediaTag.attributes),
                                    // Autoselect is inferred to be true if the default is true
                                    autoselect: getMediaTagDefault(mediaTag.attributes)
                                        || getMediaTagAutoselect(mediaTag.attributes),
                                    languageCode: preprocessLanguageCode(mediaTag.attributes.get('language')),
                                    lineNumber: mediaTag.lineNumber,
                                    fullPath: mediaTag.fullPath ?? variantStream.fullPath,
                                    codec: resolvedCodec.codec,
                                    fullCodecString: resolvedCodec.fullCodecString,
                                    pairingMask: 1n << BigInt(i),
                                    peakBitrate: mediaTag.fullPath === null ? bandwidth : null,
                                    averageBitrate: mediaTag.fullPath === null ? averageBandwidth : null,
                                    name: mediaTag.attributes.get('name'),
                                    hasOnlyKeyPackets: variantStream.hasOnlyKeyPackets,
                                    info: {
                                        type: 'video',
                                        width,
                                        height,
                                    },
                                });
                            }
                        }
                    }
                    else if (codecString === audioCodecStrings[0]) {
                        const referencedAudioMediaTags = mediaTags.filter(mediaTag => (mediaTag.attributes.get('group-id') === audioGroupId
                            && mediaTag.attributes.get('type').toLowerCase() === 'audio'));
                        if (referencedAudioMediaTags.length === 0) {
                            const resolvedCodec = await resolveCodec(audioCodecStrings, variantStream.fullPath, 'audio');
                            if (resolvedCodec) {
                                const channels = variantStream.attributes.get('channels');
                                result.push({
                                    demuxer: this,
                                    backingTrack: null,
                                    default: true,
                                    autoselect: true,
                                    languageCode: misc/* UNDETERMINED_LANGUAGE */.IR,
                                    lineNumber: variantStream.lineNumber,
                                    fullPath: variantStream.fullPath,
                                    codec: resolvedCodec.codec,
                                    fullCodecString: resolvedCodec.fullCodecString,
                                    pairingMask: 1n << BigInt(i),
                                    peakBitrate: bandwidth,
                                    averageBitrate: averageBandwidth,
                                    name,
                                    hasOnlyKeyPackets: variantStream.hasOnlyKeyPackets,
                                    info: {
                                        type: 'audio',
                                        numberOfChannels: parseChannelCount(channels),
                                    },
                                });
                            }
                        }
                        else {
                            const resolvedCodecs = await Promise.all(referencedAudioMediaTags.map(mediaTag => resolveCodec(audioCodecStrings, mediaTag.fullPath ?? variantStream.fullPath, 'audio')));
                            for (let j = 0; j < referencedAudioMediaTags.length; j++) {
                                const mediaTag = referencedAudioMediaTags[j];
                                const resolvedCodec = resolvedCodecs[j];
                                if (!resolvedCodec) {
                                    continue;
                                }
                                const channels = mediaTag.attributes.get('channels')
                                    ?? variantStream.attributes.get('channels');
                                result.push({
                                    demuxer: this,
                                    backingTrack: null,
                                    default: getMediaTagDefault(mediaTag.attributes),
                                    // Autoselect is inferred to be true if the default is true
                                    autoselect: getMediaTagDefault(mediaTag.attributes)
                                        || getMediaTagAutoselect(mediaTag.attributes),
                                    languageCode: preprocessLanguageCode(mediaTag.attributes.get('language')),
                                    lineNumber: mediaTag.lineNumber,
                                    fullPath: mediaTag.fullPath ?? variantStream.fullPath,
                                    codec: resolvedCodec.codec,
                                    fullCodecString: resolvedCodec.fullCodecString,
                                    pairingMask: 1n << BigInt(i),
                                    peakBitrate: mediaTag.fullPath === null ? bandwidth : null,
                                    averageBitrate: mediaTag.fullPath === null ? averageBandwidth : null,
                                    name: mediaTag.attributes.get('name'),
                                    hasOnlyKeyPackets: variantStream.hasOnlyKeyPackets,
                                    info: {
                                        type: 'audio',
                                        numberOfChannels: parseChannelCount(channels),
                                    },
                                });
                            }
                        }
                    }
                }
                return result;
            }));
            const internalTracks = [];
            const addInternalTrack = (track) => {
                const existingTrack = internalTracks.find(x => x.fullPath === track.fullPath && x.info.type === track.info.type);
                if (existingTrack) {
                    existingTrack.pairingMask |= track.pairingMask;
                    existingTrack.default ||= track.default;
                    existingTrack.autoselect ||= track.autoselect;
                    existingTrack.lineNumber = Math.min(existingTrack.lineNumber, track.lineNumber);
                    if (track.peakBitrate !== null) {
                        existingTrack.peakBitrate = Math.max(existingTrack.peakBitrate ?? -Infinity, track.peakBitrate);
                    }
                    if (track.averageBitrate !== null) {
                        existingTrack.averageBitrate = Math.max(existingTrack.averageBitrate ?? -Infinity, track.averageBitrate);
                    }
                    if (existingTrack.languageCode === misc/* UNDETERMINED_LANGUAGE */.IR) {
                        existingTrack.languageCode = track.languageCode;
                    }
                }
                else {
                    internalTracks.push(track);
                }
            };
            for (const variantInternalTracks of internalTracksByVariant) {
                for (const trackEntry of variantInternalTracks) {
                    addInternalTrack(trackEntry);
                }
            }
            // Order tracks by how they appear in the file
            internalTracks.sort((a, b) => a.lineNumber - b.lineNumber);
            this.trackBackings = [];
            for (const internalTrack of internalTracks) {
                if (internalTrack.info.type === 'video') {
                    this.trackBackings.push(new HlsInputVideoTrackBacking(internalTrack));
                }
                else {
                    this.trackBackings.push(new HlsInputAudioTrackBacking(internalTrack));
                }
            }
            this.internalTracks = internalTracks;
        })();
    }
    async getTrackBackings() {
        await this.readMetadata();
        (0,misc/* assert */.vA)(this.trackBackings);
        return this.trackBackings;
    }
    getMediaOffsetForDiscontinuity(discontinuityNumber) {
        let promise = this.mediaOffsets.get(discontinuityNumber);
        if (promise) {
            return promise;
        }
        promise = (async () => {
            // All playlists share their media's timestamps within a discontinuity, so the reference playlist alone
            // defines global timestamps. For the reference track, the first packet of any discontinuity lands exactly
            // on the timestamp of the discontinuity's first segment. This ensures that time starts at 0 (unless
            // PDT is used) and that discontinuities don't mess with overall timestamp continuity.
            const referenceSegmentedInput = this.getReferenceSegmentedInput();
            let segment = await referenceSegmentedInput.getFirstSegment();
            while (segment && segment.discontinuityNumber < discontinuityNumber) {
                segment = await referenceSegmentedInput.getNextSegment(segment, {});
            }
            if (!segment || segment.discontinuityNumber !== discontinuityNumber) {
                throw new Error(`The reference playlist contains no segment in discontinuity ${discontinuityNumber}, so the`
                    + ' discontinuity can\'t be synchronized across tracks. If you think this is a bug, please raise an'
                    + ' issue and include the playlist.');
            }
            const input = referenceSegmentedInput.getInputForSegment(segment);
            const rawTimestampOffset = await referenceSegmentedInput.getRawTimestampOffset(input) ?? 0;
            const firstTimestamp = await getReferenceFirstTimestamp(input);
            if (firstTimestamp === null) {
                throw new Error('The reference playlist\'s segment contains no media.');
            }
            return segment.timestamp - (rawTimestampOffset + firstTimestamp);
        })();
        this.mediaOffsets.set(discontinuityNumber, promise);
        return promise;
    }
    getReferenceSegmentedInput() {
        if (!this.hasMasterPlaylist) {
            return this.segmentedInputs[0];
        }
        (0,misc/* assert */.vA)(this.internalTracks);
        // Prefer the cheapest video track, since video timestamps are straightforward and its segments are
        // cheap to load. I-frame variants are a last resort.
        const regularTracks = this.internalTracks.filter(x => !x.hasOnlyKeyPackets);
        const candidates = regularTracks.length > 0 ? regularTracks : this.internalTracks;
        const videoCandidates = candidates.filter(x => x.info.type === 'video');
        const pool = videoCandidates.length > 0 ? videoCandidates : candidates;
        const index = (0,misc/* arrayArgmin */.Yg)(pool, x => x.peakBitrate ?? Infinity);
        (0,misc/* assert */.vA)(index !== -1);
        return this.getSegmentedInputForPath(pool[index].fullPath);
    }
    getSegmentedInputForPath(path) {
        let segmentedInput = this.segmentedInputs.find(x => x.path === path);
        if (segmentedInput) {
            return segmentedInput;
        }
        let decls = null;
        if (this.internalTracks) {
            const tracks = this.internalTracks.filter(x => x.fullPath === path);
            decls = tracks.map(x => ({ type: x.info.type }));
        }
        segmentedInput = new HlsSegmentedInput(this, path, decls, null);
        this.segmentedInputs.push(segmentedInput);
        return segmentedInput;
    }
    async getMetadataTags() {
        return {};
    }
    async getMimeType() {
        return hls_misc/* HLS_MIME_TYPE */.is;
    }
    dispose() {
        if (this.segmentedInputs) {
            for (const segInput of this.segmentedInputs) {
                segInput.dispose();
            }
            this.segmentedInputs.length = 0;
        }
    }
}
class HlsInputTrackBacking {
    constructor(internalTrack) {
        this.internalTrack = internalTrack;
        this.hydrationPromise = null;
    }
    hydrate() {
        return this.hydrationPromise ??= (async () => {
            const segmentedInput = this.internalTrack.demuxer.getSegmentedInputForPath(this.internalTrack.fullPath);
            let trackBacking = null;
            const trackBackings = await segmentedInput.getTrackBackings();
            const matchingType = trackBackings.filter(x => x.getType() === this.getType());
            if (matchingType.length === 1) {
                // Avoids reading fields on the track
                trackBacking = matchingType[0];
            }
            else {
                if (this instanceof HlsInputVideoTrackBacking) {
                    for (const backing of matchingType) {
                        if ((await backing.getCodec()) === this.getCodec()) {
                            trackBacking = backing;
                            break;
                        }
                    }
                }
                else {
                    (0,misc/* assert */.vA)(this instanceof HlsInputAudioTrackBacking);
                    for (const backing of matchingType) {
                        if ((await backing.getCodec()) === this.getCodec()) {
                            trackBacking = backing;
                            break;
                        }
                    }
                }
            }
            if (!trackBacking) {
                throw new Error('Could not find matching track in underlying media data.');
            }
            this.internalTrack.backingTrack = trackBacking;
        })();
    }
    /** If the backing track is already present, delegate synchronously; otherwise, hydrate first. */
    delegate(fn) {
        if (this.internalTrack.backingTrack) {
            return fn();
        }
        return this.hydrate().then(fn);
    }
    getCodec() {
        throw new Error('Not implemented on base class.');
    }
    getDisposition() {
        return {
            ...metadata/* DEFAULT_TRACK_DISPOSITION */.gM,
            // Meanings are swapped in HLS: "Default" means that a track is the primary track.
            default: this.internalTrack.autoselect,
            primary: this.internalTrack.default,
        };
    }
    getPairingMask() {
        return this.internalTrack.pairingMask;
    }
    getInternalCodecId() {
        return null;
    }
    getLanguageCode() {
        return this.internalTrack.languageCode;
    }
    getName() {
        return this.internalTrack.name;
    }
    getNumber() {
        (0,misc/* assert */.vA)(this.internalTrack.demuxer.internalTracks);
        const trackType = this.internalTrack.info.type;
        let number = 0;
        for (const track of this.internalTrack.demuxer.internalTracks) {
            if (track.info.type === trackType) {
                number++;
            }
            if (track === this.internalTrack) {
                break;
            }
        }
        return number;
    }
    getTimeResolution() {
        return this.delegate(() => this.internalTrack.backingTrack.getTimeResolution());
    }
    isRelativeToUnixEpoch() {
        return this.delegate(() => this.internalTrack.backingTrack.isRelativeToUnixEpoch());
    }
    getUnixTimeForTimestamp(timestamp) {
        return this.delegate(() => this.internalTrack.backingTrack.getUnixTimeForTimestamp(timestamp));
    }
    getBitrate() {
        return this.internalTrack.peakBitrate;
    }
    getAverageBitrate() {
        return this.internalTrack.averageBitrate;
    }
    async getDurationFromMetadata(options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getDurationFromMetadata(options);
    }
    async getLiveRefreshInterval() {
        await this.hydrate();
        return this.internalTrack.backingTrack.getLiveRefreshInterval();
    }
    getHasOnlyKeyPackets() {
        return this.internalTrack.hasOnlyKeyPackets || null;
    }
    async getFirstPacket(options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getFirstPacket(options);
    }
    async getPacket(timestamp, options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getPacket(timestamp, options);
    }
    async getKeyPacket(timestamp, options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getKeyPacket(timestamp, options);
    }
    async getNextPacket(packet, options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getNextPacket(packet, options);
    }
    async getNextKeyPacket(packet, options) {
        await this.hydrate();
        return this.internalTrack.backingTrack.getNextKeyPacket(packet, options);
    }
}
class HlsInputVideoTrackBacking extends HlsInputTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
    }
    get backingVideoTrack() {
        return this.internalTrack.backingTrack;
    }
    getType() {
        return 'video';
    }
    getCodec() {
        return this.internalTrack.codec;
    }
    getCodedWidth() {
        return this.delegate(() => this.backingVideoTrack.getCodedWidth());
    }
    getCodedHeight() {
        return this.delegate(() => this.backingVideoTrack.getCodedHeight());
    }
    getSquarePixelWidth() {
        return this.delegate(() => this.backingVideoTrack.getSquarePixelWidth());
    }
    getSquarePixelHeight() {
        return this.delegate(() => this.backingVideoTrack.getSquarePixelHeight());
    }
    getMetadataDisplayWidth() {
        if (this.backingVideoTrack) {
            return null;
        }
        return this.internalTrack.info.width;
    }
    getMetadataDisplayHeight() {
        if (this.backingVideoTrack) {
            return null;
        }
        return this.internalTrack.info.height;
    }
    getTransformationMatrix() {
        return this.delegate(() => this.backingVideoTrack.getTransformationMatrix());
    }
    async getColorSpace() {
        await this.hydrate();
        return this.backingVideoTrack.getColorSpace();
    }
    async canBeTransparent() {
        await this.hydrate();
        return this.backingVideoTrack.canBeTransparent();
    }
    getMetadataCodecParameterString() {
        if (this.backingVideoTrack) {
            return null;
        }
        return this.internalTrack.fullCodecString;
    }
    async getDecoderConfig() {
        await this.hydrate();
        if ((await this.backingVideoTrack.getCodec()) !== this.getCodec()) {
            // We check as late as possible, and we gotta check here
            throw new Error('The codec in the playlist doesn\'t match the codec of the media data.');
        }
        return this.backingVideoTrack.getDecoderConfig();
    }
}
class HlsInputAudioTrackBacking extends HlsInputTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
    }
    get backingAudioTrack() {
        return this.internalTrack.backingTrack;
    }
    getType() {
        return 'audio';
    }
    getCodec() {
        return this.internalTrack.codec;
    }
    getNumberOfChannels() {
        if (this.internalTrack.info.numberOfChannels !== null) {
            return this.internalTrack.info.numberOfChannels;
        }
        return this.delegate(() => this.backingAudioTrack.getNumberOfChannels());
    }
    getSampleRate() {
        return this.delegate(() => this.backingAudioTrack.getSampleRate());
    }
    getMetadataCodecParameterString() {
        if (this.backingAudioTrack) {
            return null;
        }
        return this.internalTrack.fullCodecString;
    }
    async getDecoderConfig() {
        await this.hydrate();
        if ((await this.backingAudioTrack.getCodec()) !== this.getCodec()) {
            // We check as late as possible, and we gotta check here
            throw new Error('The codec in the playlist doesn\'t match the codec of the media data.');
        }
        return this.backingAudioTrack.getDecoderConfig();
    }
}
const getMediaTagDefault = (attributes) => {
    const value = attributes.get('default');
    if (value === null) {
        return false;
    }
    const normalized = value.toUpperCase();
    if (normalized === 'YES') {
        return true;
    }
    if (normalized === 'NO') {
        return false;
    }
    throw new Error(`Invalid M3U8 file; #EXT-X-MEDIA DEFAULT attribute must be YES or NO, got "${value}".`);
};
const getMediaTagAutoselect = (attributes) => {
    const value = attributes.get('autoselect');
    if (value === null) {
        return false;
    }
    const normalized = value.toUpperCase();
    if (normalized === 'YES') {
        return true;
    }
    if (normalized === 'NO') {
        return false;
    }
    throw new Error(`Invalid M3U8 file; #EXT-X-MEDIA AUTOSELECT attribute must be YES or NO, got "${value}".`);
};
const preprocessLanguageCode = (code) => {
    if (code === null) {
        return misc/* UNDETERMINED_LANGUAGE */.IR;
    }
    const languageSubtag = code.split('-')[0];
    if (!languageSubtag) {
        return misc/* UNDETERMINED_LANGUAGE */.IR;
    }
    // Technically invalid, for now: The language subtag might be a language code from ISO 639-1,
    // ISO 639-2, ISO 639-3, ISO 639-5 or some other thing (source: Wikipedia). But, `languageCode` is
    // documented as ISO 639-2. Changing the definition would be a breaking change. This will get
    // cleaned up in the future by defining languageCode to be BCP 47 instead.
    return languageSubtag;
};
const parseChannelCount = (channels) => {
    if (channels === null) {
        return null;
    }
    const [count, objectCodingIdentifiers] = channels.split('/');
    if (objectCodingIdentifiers !== undefined && objectCodingIdentifiers !== '-') {
        // For object-based audio (like Dolby Atmos' "16/JOC"), the count isn't the output number of channels
        return null;
    }
    const number = Number(count);
    return Number.isInteger(number) && number > 0 ? number : null;
};


/***/ },

/***/ 7972
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   $j: () => (/* binding */ TIMESTAMP_PRIV_OWNER),
/* harmony export */   Bp: () => (/* binding */ TAG_DEFINE),
/* harmony export */   DT: () => (/* binding */ TAG_I_FRAMES_ONLY),
/* harmony export */   EF: () => (/* binding */ TAG_MEDIA),
/* harmony export */   H$: () => (/* binding */ HlsPlaylistVariables),
/* harmony export */   Hw: () => (/* binding */ AttributeList),
/* harmony export */   L2: () => (/* binding */ TAG_KEY),
/* harmony export */   _2: () => (/* binding */ TAG_MEDIA_SEQUENCE),
/* harmony export */   bW: () => (/* binding */ TAG_PROGRAM_DATE_TIME),
/* harmony export */   c$: () => (/* binding */ TAG_STREAM_INF),
/* harmony export */   dY: () => (/* binding */ TAG_ENDLIST),
/* harmony export */   e9: () => (/* binding */ TAG_EXTINF),
/* harmony export */   g4: () => (/* binding */ TAG_I_FRAME_STREAM_INF),
/* harmony export */   gS: () => (/* binding */ TAG_DISCONTINUITY_SEQUENCE),
/* harmony export */   i$: () => (/* binding */ TAG_DISCONTINUITY),
/* harmony export */   is: () => (/* binding */ HLS_MIME_TYPE),
/* harmony export */   nf: () => (/* binding */ canIgnoreLine),
/* harmony export */   sA: () => (/* binding */ TAG_MAP),
/* harmony export */   v6: () => (/* binding */ TAG_BYTERANGE),
/* harmony export */   xe: () => (/* binding */ TAG_TARGETDURATION),
/* harmony export */   zA: () => (/* binding */ TAG_PLAYLIST_TYPE)
/* harmony export */ });
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2641);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(2106);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */


const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl';
const TAG_STREAM_INF = '#EXT-X-STREAM-INF:';
const TAG_I_FRAME_STREAM_INF = '#EXT-X-I-FRAME-STREAM-INF:';
const TAG_MEDIA = '#EXT-X-MEDIA:';
const TAG_DEFINE = '#EXT-X-DEFINE:';
const TAG_EXTINF = '#EXTINF:';
const TAG_MAP = '#EXT-X-MAP:';
const TAG_KEY = '#EXT-X-KEY:';
const TAG_MEDIA_SEQUENCE = '#EXT-X-MEDIA-SEQUENCE:';
const TAG_BYTERANGE = '#EXT-X-BYTERANGE:';
const TAG_PROGRAM_DATE_TIME = '#EXT-X-PROGRAM-DATE-TIME:';
const TAG_DISCONTINUITY = '#EXT-X-DISCONTINUITY';
const TAG_DISCONTINUITY_SEQUENCE = '#EXT-X-DISCONTINUITY-SEQUENCE:';
const TAG_TARGETDURATION = '#EXT-X-TARGETDURATION:';
const TAG_ENDLIST = '#EXT-X-ENDLIST';
const TAG_PLAYLIST_TYPE = '#EXT-X-PLAYLIST-TYPE:';
const TAG_I_FRAMES_ONLY = '#EXT-X-I-FRAMES-ONLY';
// Owner of the ID3 PRIV frame through which packed audio segments carry the timestamp of their first sample
// (RFC 8216, Section 3.4)
const TIMESTAMP_PRIV_OWNER = 'com.apple.streaming.transportStreamTimestamp';
const canIgnoreLine = (line) => line.length === 0 || (line.startsWith('#') && !line.startsWith('#EXT'));
class AttributeList {
    constructor(str, variables) {
        this._attributes = {};
        let key = '';
        let value = '';
        let inValue = false;
        let inQuotes = false;
        let quotedValue = false;
        const flushAttribute = () => {
            if (!key) {
                return;
            }
            const attributeName = key.trim().toLowerCase();
            if (Object.prototype.hasOwnProperty.call(this._attributes, attributeName)) {
                // "AttributeName MUST NOT appear more than once in a given attribute-list.
                // Clients SHOULD refuse to parse such Playlists."
                _logging_js__WEBPACK_IMPORTED_MODULE_0__/* .Logging */ .y._warn(`Duplicate AttributeName "${attributeName}"; using last value`);
            }
            // quoted-string and hexadecimal-sequence AttributeValues are subject to variable substitution
            const shouldSubstitute = quotedValue || value.startsWith('0x') || value.startsWith('0X');
            this._attributes[attributeName] = shouldSubstitute && variables
                ? variables.substitute(value)
                : value;
            key = '';
            value = '';
            inValue = false;
            quotedValue = false;
        };
        for (let i = 0; i < str.length; i++) {
            const char = str[i];
            if (char === '"') {
                if (inValue && !inQuotes && value.length === 0) {
                    quotedValue = true;
                }
                inQuotes = !inQuotes;
            }
            else if (char === '=' && !inValue && !inQuotes) {
                inValue = true;
            }
            else if (char === ',' && !inQuotes) {
                flushAttribute();
            }
            else if (inValue) {
                value += char;
            }
            else {
                key += char;
            }
        }
        if (inQuotes) {
            throw new Error('Invalid M3U8 file; unterminated quoted-string AttributeValue.');
        }
        flushAttribute();
    }
    get(name) {
        return this._attributes[name.toLowerCase()] ?? null;
    }
    getAsNumber(name) {
        const value = this.get(name);
        if (value === null) {
            return null;
        }
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
    }
    merge(other) {
        Object.assign(this._attributes, other._attributes);
    }
}
// Variable name `token_1` is referenced as `{$token_1}`
const VARIABLE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const VARIABLE_REFERENCE_PATTERN = /\{\$([A-Za-z0-9_-]+)\}/g;
// Variable values may reference earlier variables, so substitution can grow output exponentially ("billion laughs")
const MAX_TOTAL_SUBSTITUTED_LENGTH = 2 ** 26;
class HlsPlaylistVariables {
    constructor(playlistPath, importedVariables) {
        this.playlistPath = playlistPath;
        this.importedVariables = importedVariables;
        this.variables = new Map();
        this.totalSubstitutedLength = 0;
    }
    define(str) {
        const attributes = new AttributeList(str, this);
        const name = attributes.get('name');
        const importedName = attributes.get('import');
        const queryParameterName = attributes.get('queryparam');
        const declarationCount = [name, importedName, queryParameterName]
            .filter(value => value !== null)
            .length;
        if (declarationCount !== 1) {
            throw new Error('Invalid #EXT-X-DEFINE tag; exactly one of NAME, IMPORT, or QUERYPARAM must be present.');
        }
        if (name !== null) {
            const value = attributes.get('value');
            if (value === null) {
                throw new Error('Invalid #EXT-X-DEFINE tag; NAME requires VALUE.');
            }
            this.set(name, value);
        }
        else if (importedName !== null) {
            const value = this.importedVariables?.get(importedName);
            if (value === undefined) {
                throw new Error(`Invalid #EXT-X-DEFINE tag; cannot import undefined variable "${importedName}".`);
            }
            this.set(importedName, value);
        }
        else if (queryParameterName !== null) {
            const value = (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .getQueryParameter */ .q0)(this.playlistPath, queryParameterName);
            if (value === null) {
                throw new Error(`Invalid #EXT-X-DEFINE tag; query parameter "${queryParameterName}" is missing.`);
            }
            this.set(queryParameterName, value);
        }
    }
    substitute(value) {
        return value.replaceAll(VARIABLE_REFERENCE_PATTERN, (_reference, name) => {
            const replacement = this.variables.get(name);
            if (replacement === undefined) {
                throw new Error(`Invalid M3U8 file; variable "${name}" is referenced before being defined.`);
            }
            this.totalSubstitutedLength += replacement.length;
            if (this.totalSubstitutedLength > MAX_TOTAL_SUBSTITUTED_LENGTH) {
                throw new Error('Invalid M3U8 file; variable substitution produces an excessive amount of data.');
            }
            return replacement;
        });
    }
    get(name) {
        return this.variables.get(name);
    }
    set(name, value) {
        if (!VARIABLE_NAME_PATTERN.test(name)) {
            throw new Error(`Invalid #EXT-X-DEFINE tag; invalid variable name "${name}".`);
        }
        if (this.variables.has(name)) {
            // "Parsers that encounter duplicate Variable Name declarations MUST fail to parse the Playlist."
            throw new Error(`Invalid #EXT-X-DEFINE tag; variable "${name}" is already defined.`);
        }
        this.variables.set(name, value);
    }
}


/***/ },

/***/ 3882
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   D8: () => (/* binding */ prefer),
/* harmony export */   Kh: () => (/* binding */ InputTrack),
/* harmony export */   N0: () => (/* binding */ InputVideoTrack),
/* harmony export */   NY: () => (/* binding */ queryInputTracks),
/* harmony export */   Uj: () => (/* binding */ mergeInputTrackQueries),
/* harmony export */   Yi: () => (/* binding */ InputAudioTrack),
/* harmony export */   i8: () => (/* binding */ desc),
/* harmony export */   vo: () => (/* binding */ toValidatedInputTrackQuery)
/* harmony export */ });
/* unused harmony exports asc, findUnderlyingFrameRate */
/* harmony import */ var _codec_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(4998);
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(9695);
/* harmony import */ var _custom_coder_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6017);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(2641);
/* harmony import */ var _media_sink_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(1450);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(5098);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */







/**
 * Represents a media track in an input file.
 * @group Input files & tracks
 * @public
 */
class InputTrack {
    /** @internal */
    constructor(input, backing) {
        this.input = input;
        this._backing = backing;
    }
    /** Returns true if and only if this track is a video track. */
    isVideoTrack() {
        return this instanceof InputVideoTrack;
    }
    /** Returns true if and only if this track is an audio track. */
    isAudioTrack() {
        return this instanceof InputAudioTrack;
    }
    /**
     * The unique ID of this track in the input file, which is its 1-based index in the list of tracks returned by
     * {@link Input.getTracks}.
     */
    get id() {
        const backings = this.input._trackBackingsCache;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(backings);
        const index = backings.indexOf(this._backing);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(index !== -1);
        return index + 1;
    }
    /**
     * The 1-based index of this track among all tracks of the same type in the input file. For example, the first
     * video track has number 1, the second video track has number 2, and so on. The index refers to the order in
     * which the tracks are returned by {@link Input.getTracks}.
     */
    get number() {
        return this._backing.getNumber();
    }
    /**
     * Returns the identifier of the codec used internally by the container. It is not homogenized by Mediabunny
     * and depends entirely on the container format.
     *
     * This method can be used to determine the codec of a track in case Mediabunny doesn't know that codec.
     *
     * - For ISOBMFF files, this resolves to the name of the Sample Description Box (e.g. `'avc1'`).
     * - For Matroska files, this resolves to the value of the `CodecID` element.
     * - For WAVE files, this resolves to the value of the format tag in the `'fmt '` chunk.
     * - For ADTS files, this resolves to the `MPEG-4 Audio Object Type`.
     * - For MPEG-TS files, this resolves to the `streamType` value from the Program Map Table.
     * - In all other cases, this resolves to `null`.
     */
    async getInternalCodecId() {
        return this._backing.getInternalCodecId();
    }
    /**
     * See {@link InputTrack.getInternalCodecId}.
     * @deprecated Use {@link InputTrack.getInternalCodecId} instead.
     */
    get internalCodecId() {
        return requireSync(this._backing.getInternalCodecId(), 'internalCodecId', 'getInternalCodecId');
    }
    /**
     * Returns the ISO 639-2/T language code for this track. If the language is unknown, this resolves to `'und'`
     * (undetermined).
     */
    async getLanguageCode() {
        return this._backing.getLanguageCode();
    }
    /**
     * The ISO 639-2/T language code for this track. If the language is unknown, this field is `'und'` (undetermined).
     * @deprecated Use {@link InputTrack.getLanguageCode} instead.
     */
    get languageCode() {
        return requireSync(this._backing.getLanguageCode(), 'languageCode', 'getLanguageCode');
    }
    /** Returns the user-defined name for this track. */
    async getName() {
        return this._backing.getName();
    }
    /**
     * A user-defined name for this track.
     * @deprecated Use {@link InputTrack.getName} instead.
     */
    get name() {
        return requireSync(this._backing.getName(), 'name', 'getName');
    }
    /**
     * Returns a positive number x such that all timestamps and durations of all packets of this track are
     * integer multiples of 1/x.
     */
    async getTimeResolution() {
        return this._backing.getTimeResolution();
    }
    /**
     * A positive number x such that all timestamps and durations of all packets of this track are
     * integer multiples of 1/x.
     * @deprecated Use {@link InputTrack.getTimeResolution} instead.
     */
    get timeResolution() {
        return requireSync(this._backing.getTimeResolution(), 'timeResolution', 'getTimeResolution');
    }
    /**
     * Returns whether the timestamps of this track are relative to the Unix epoch (January 1, 1970 00:00:00 UTC).
     * When `true`, each timestamp maps to a definitive point in time.
     */
    async isRelativeToUnixEpoch() {
        return this._backing.isRelativeToUnixEpoch();
    }
    /**
     * Returns the Unix time (in seconds since January 1, 1970 00:00:00 UTC) that the given track timestamp (in seconds)
     * maps to, or `null` if there is no such mapping. This provides a piecewise-continuous mapping from this track's
     * timestamp space into wall-clock time. Such mapping exists, for example, for HLS playlists with
     * `#EXT-X-PROGRAM-DATE-TIME` tags present.
     *
     * This mapping can be available even when {@link InputTrack.isRelativeToUnixEpoch} is `false`, for example for HLS
     * streams with program date time information but with {@link HlsInputFormatOptions.offsetTimestampsByDateTime}
     * set to `false`.
     */
    async getUnixTimeForTimestamp(timestamp) {
        return this._backing.getUnixTimeForTimestamp(timestamp);
    }
    /**
     * Whether the track's timestamps can be mapped to Unix wall clock time via
     * {@link InputTrack.getUnixTimeForTimestamp}.
     */
    async hasUnixTimeMapping() {
        return (await this._backing.getUnixTimeForTimestamp(await this.getFirstTimestamp())) !== null;
    }
    /** Returns the track's disposition, i.e. information about its intended usage. */
    async getDisposition() {
        return this._backing.getDisposition();
    }
    /**
     * The track's disposition, i.e. information about its intended usage.
     * @deprecated Use {@link InputTrack.getDisposition} instead.
     */
    get disposition() {
        return requireSync(this._backing.getDisposition(), 'disposition', 'getDisposition');
    }
    /**
     * Returns the peak bitrate of the track in bits per second, as specified in the track's metadata. This might not
     * match the actual media data's bitrate.
     */
    async getBitrate() {
        return this._backing.getBitrate();
    }
    /**
     * Returns the average bitrate of the track in bits per second, as specified in the track's metadata. This might
     * not match the actual media data's bitrate.
     */
    async getAverageBitrate() {
        return this._backing.getAverageBitrate();
    }
    /**
     * Returns the start timestamp of the first packet of this track, in seconds. While often near zero, this value
     * may be positive or even negative. A negative starting timestamp means the track's timing has been offset. Samples
     * with a negative timestamp should not be presented.
     *
     * Returns 0 if the track has no packets. Use {@link InputTrack.getFirstTimestampOrNull} to have it
     * return `null` instead.
     */
    async getFirstTimestamp() {
        return (await this.getFirstTimestampOrNull()) ?? 0;
    }
    /**
     * Like {@link InputTrack.getFirstTimestamp}, but returns `null` when the track has no packets.
     */
    async getFirstTimestampOrNull() {
        const firstPacket = await this._backing.getFirstPacket({ metadataOnly: true });
        return firstPacket?.timestamp ?? null;
    }
    /**
     * Returns the end timestamp of the last packet of this track, in seconds.
     *
     * By default, when the underlying media is live, this method will only resolve once the live stream ends. If you
     * want to query the current end timestamp of the stream, set {@link PacketRetrievalOptions.skipLiveWait} to `true`
     * in the options.
     *
     * Returns 0 if the track has no packets. Use {@link InputTrack.computeDurationOrNull} to have it
     * return `null` instead.
     */
    async computeDuration(options) {
        return (await this.computeDurationOrNull(options)) ?? 0;
    }
    /**
     * Like {@link InputTrack.computeDuration}, but returns `null` when the track has no packets.
     */
    async computeDurationOrNull(options) {
        const lastPacket = await this._backing.getPacket(Infinity, { metadataOnly: true, ...options });
        if (!lastPacket) {
            return null;
        }
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .roundToDivisor */ .gl)(lastPacket.timestamp + lastPacket.duration, await this.getTimeResolution());
    }
    /**
     * Gets the duration (end timestamp) in seconds of this track from metadata stored in the file. This value may be
     * approximate or diverge from the actual, precise duration returned by `.computeDuration()`, but compared to that
     * method, this method is cheaper. When the duration cannot be determined from the file metadata, `null`
     * is returned.
     *
     * By default, when the underlying media is live, this method will only resolve once the live stream
     * ends. If you want to query the current duration of the media, set
     * {@link DurationMetadataRequestOptions.skipLiveWait} to `true` in the options.
     */
    async getDurationFromMetadata(options = {}) {
        return this._backing.getDurationFromMetadata(options);
    }
    /**
     * Computes aggregate packet statistics for this track, such as average packet rate or bitrate.
     *
     * @param targetPacketCount - This optional parameter sets a target for how many packets this method must have
     * looked at before it can return early; this means, you can use it to aggregate only a subset (prefix) of all
     * packets. This is very useful for getting a great estimate of video frame rate without having to scan through the
     * entire file.
     *
     * By default, when the underlying media is live and `targetPacketCount` is not set, this method will only resolve
     * once the live stream ends. If you want to query the current packet statistics of the stream, set
     * {@link PacketRetrievalOptions.skipLiveWait} to `true` in the options.
     */
    async computePacketStats(targetPacketCount = Infinity, options) {
        const sink = new _media_sink_js__WEBPACK_IMPORTED_MODULE_4__/* .EncodedPacketSink */ .kQ(this);
        let startTimestamp = Infinity;
        let endTimestamp = -Infinity;
        let packetCount = 0;
        let totalPacketBytes = 0;
        for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true, ...options })) {
            if (packetCount >= targetPacketCount
                // This additional condition is needed to produce correct results with out-of-presentation-order packets
                && packet.timestamp >= endTimestamp
                // Rates over a zero time span would be infinite, so let's keep going until there's a span
                && endTimestamp > startTimestamp) {
                break;
            }
            startTimestamp = Math.min(startTimestamp, packet.timestamp);
            endTimestamp = Math.max(endTimestamp, packet.timestamp + packet.duration);
            packetCount++;
            totalPacketBytes += packet.byteLength;
        }
        const timeSpan = endTimestamp - startTimestamp;
        return {
            packetCount,
            averagePacketRate: packetCount > 0
                ? Number((packetCount / timeSpan).toPrecision(16)) // Intentionally Infinity if the span is 0
                : 0,
            averageBitrate: totalPacketBytes > 0
                ? Number((8 * totalPacketBytes / timeSpan).toPrecision(16)) // Intentionally Infinity if the span is 0
                : 0,
        };
    }
    /**
     * Whether or not this track is currently live, meaning the media's end is still unknown.
     *
     * The value returned by this method may change over time as the track stops being live. To keep track of the
     * track's live status, poll this method at the track's refresh interval
     * via {@link InputTrack.getLiveRefreshInterval}.
     */
    async isLive() {
        return (await this._backing.getLiveRefreshInterval()) !== null;
    }
    /**
     * Returns the track's live refresh interval in seconds, or `null` if the track is not live. This interval describes
     * the time it takes, on average, for new live media data to become available.
     */
    async getLiveRefreshInterval() {
        return this._backing.getLiveRefreshInterval();
    }
    /**
     * Returns `true` if this track can be paired with the given track. Two tracks being pairable means they can be
     * presented (displayed) together.
     *
     * Returns `false` if `other` equals `this`.
     */
    canBePairedWith(other) {
        if (!(other instanceof InputTrack)) {
            throw new TypeError('other must be an InputTrack.');
        }
        if (this.input !== other.input || this === other) {
            return false;
        }
        return (this._backing.getPairingMask() & other._backing.getPairingMask()) !== 0n;
    }
    /**
     * Gets the list of other tracks that can be paired with this track. An optional query can be provided to narrow
     * down the results.
     */
    async getPairableTracks(query) {
        return this.input.getTracks(mergeInputTrackQueries({
            filter: t => t.canBePairedWith(this),
        }, query));
    }
    /**
     * Gets the list of other video tracks that can be paired with this track. An optional query can be provided to
     * narrow down the results.
     */
    async getPairableVideoTracks(query) {
        return this.input.getVideoTracks(mergeInputTrackQueries({
            filter: t => t.canBePairedWith(this),
        }, query));
    }
    /**
     * Gets the list of other audio tracks that can be paired with this track. An optional query can be provided to
     * narrow down the results.
     */
    async getPairableAudioTracks(query) {
        return this.input.getAudioTracks(mergeInputTrackQueries({
            filter: t => t.canBePairedWith(this),
        }, query));
    }
    /** Returns the primary track that can be paired with this track, optionally steered by the provided query. */
    async getPrimaryPairableVideoTrack(query) {
        return this.input.getPrimaryVideoTrack(mergeInputTrackQueries({
            filter: t => t.canBePairedWith(this),
        }, query));
    }
    /** Returns the primary track that can be paired with this track, optionally steered by the provided query. */
    async getPrimaryPairableAudioTrack(query) {
        return this.input.getPrimaryAudioTrack(mergeInputTrackQueries({
            filter: t => t.canBePairedWith(this),
        }, query));
    }
    /** Returns `true` if there is another track that can be paired with this track. */
    async hasPairableTrack(predicate) {
        predicate &&= toValidatedPredicate(predicate);
        const tracks = await this.input.getTracks();
        for (const track of tracks) {
            if (!this.canBePairedWith(track)) {
                continue;
            }
            if (!predicate || await predicate(track)) {
                return true;
            }
        }
        return false;
    }
    /** Returns `true` if there is a video track that can be paired with this track. */
    hasPairableVideoTrack(predicate) {
        predicate &&= toValidatedPredicate(predicate);
        return this.hasPairableTrack(async (x) => x.isVideoTrack() && (!predicate || await predicate(x)));
    }
    /** Returns `true` if there is an audio track that can be paired with this track. */
    hasPairableAudioTrack(predicate) {
        predicate &&= toValidatedPredicate(predicate);
        return this.hasPairableTrack(async (x) => x.isAudioTrack() && (!predicate || await predicate(x)));
    }
}
const requireSync = (value, getterName, asyncName) => {
    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(value)) {
        throw new Error(`'${getterName}' is deprecated and not available synchronously for this track. Use the preferred`
            + ` '${asyncName}()' instead.`);
    }
    return value;
};
const toValidatedPredicate = (predicate) => {
    if (predicate !== undefined && typeof predicate !== 'function') {
        throw new TypeError('predicate, when provided, must be a function.');
    }
    return predicate
        ? (track) => {
            const handle = (result) => {
                if (typeof result !== 'boolean') {
                    throw new TypeError('predicate must return or resolve to a boolean value.');
                }
                return result;
            };
            const result = predicate(track);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(result)) {
                return result.then(handle);
            }
            return handle(result);
        }
        : undefined;
};
/**
 * Represents a video track in an input file.
 * @group Input files & tracks
 * @public
 */
class InputVideoTrack extends InputTrack {
    /** @internal */
    constructor(input, backing) {
        super(input, backing);
        /** @internal */
        this._pixelAspectRatioCache = null;
    }
    get type() {
        return 'video';
    }
    /** The codec of the track's packets. */
    async getCodec() {
        return this._backing.getCodec();
    }
    /**
     * The codec of the track's packets.
     * @deprecated Use {@link InputVideoTrack.getCodec} instead.
     */
    get codec() {
        return requireSync(this._backing.getCodec(), 'codec', 'getCodec');
    }
    async hasOnlyKeyPackets() {
        return (await this._backing.getHasOnlyKeyPackets?.())
            ?? (await this._backing.getCodec() === 'prores'); // Only ProRes is fully intra-frame
    }
    /** Returns the width in pixels of the track's coded samples, before any transformations or rotations. */
    async getCodedWidth() {
        return this._backing.getCodedWidth();
    }
    /**
     * The width in pixels of the track's coded samples, before any transformations or rotations.
     * @deprecated Use {@link InputVideoTrack.getCodedWidth} instead.
     */
    get codedWidth() {
        return requireSync(this._backing.getCodedWidth(), 'codedWidth', 'getCodedWidth');
    }
    /** Returns the height in pixels of the track's coded samples, before any transformations or rotations. */
    async getCodedHeight() {
        return this._backing.getCodedHeight();
    }
    /**
     * The height in pixels of the track's coded samples, before any transformations or rotations.
     * @deprecated Use {@link InputVideoTrack.getCodedHeight} instead.
     */
    get codedHeight() {
        return requireSync(this._backing.getCodedHeight(), 'codedHeight', 'getCodedHeight');
    }
    /**
     * Returns the row-major 3x3 affine transformation matrix that is used to transform the raw video frames before they
     * are displayed. The raw frames are assumed to be placed with their top-left corner at the origin (0,0).
     *
     * Usually, this matrix models a rotation and a flip. Depending on the file, it may also contain a translation
     * component. When displaying video, you should typically ignore the translation component and display the center of
     * the transformed frame in the center of the viewport.
     */
    async getTransformationMatrix() {
        return this._backing.getTransformationMatrix();
    }
    /**
     * Returns the angle in degrees by which the track's frames should be rotated (clockwise). The rotation is
     * applied before flipping.
     */
    async getRotation() {
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .extractRotationFromMatrix */ .vF)(await this._backing.getTransformationMatrix());
    }
    /**
     * The angle in degrees by which the track's frames should be rotated (clockwise).
     * @deprecated Use {@link InputVideoTrack.getRotation} instead.
     */
    get rotation() {
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .extractRotationFromMatrix */ .vF)(requireSync(this._backing.getTransformationMatrix(), 'rotation', 'getRotation'));
    }
    /**
     * Returns whether the track's frames should be flipped horizontally (about the vertical axis), after rotation.
     */
    async getFlip() {
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .matrixIsFlipped */ .GQ)(await this._backing.getTransformationMatrix());
    }
    /**
     * Returns the width of the track's frames in square pixels, adjusted for pixel aspect ratio but before rotation.
     */
    async getSquarePixelWidth() {
        return this._backing.getSquarePixelWidth();
    }
    /**
     * The width of the track's frames in square pixels, adjusted for pixel aspect ratio but before rotation.
     * @deprecated Use {@link InputVideoTrack.getSquarePixelWidth} instead.
     */
    get squarePixelWidth() {
        return requireSync(this._backing.getSquarePixelWidth(), 'squarePixelWidth', 'getSquarePixelWidth');
    }
    /**
     * Returns the height of the track's frames in square pixels, adjusted for pixel aspect ratio but before rotation.
     */
    async getSquarePixelHeight() {
        return this._backing.getSquarePixelHeight();
    }
    /**
     * The height of the track's frames in square pixels, adjusted for pixel aspect ratio but before rotation.
     * @deprecated Use {@link InputVideoTrack.getSquarePixelHeight} instead.
     */
    get squarePixelHeight() {
        return requireSync(this._backing.getSquarePixelHeight(), 'squarePixelHeight', 'getSquarePixelHeight');
    }
    /**
     * Returns the pixel aspect ratio of the track's frames as a rational number in its reduced form. Most videos use
     * square pixels (1:1).
     */
    async getPixelAspectRatio() {
        // Potential minor async race condition here if called twice, but doesn't matter since the computation is
        // so cheap
        return this._pixelAspectRatioCache ??= toPixelAspectRatio((await this.getSquarePixelWidth()) * (await this.getCodedHeight()), (await this.getSquarePixelHeight()) * (await this.getCodedWidth()));
    }
    /**
     * The pixel aspect ratio of the track's frames, as a rational number in its reduced form. Most videos use
     * square pixels (1:1).
     * @deprecated Use {@link InputVideoTrack.getPixelAspectRatio} instead.
     */
    get pixelAspectRatio() {
        return this._pixelAspectRatioCache ??= toPixelAspectRatio(requireSync(this._backing.getSquarePixelWidth(), 'pixelAspectRatio', 'getPixelAspectRatio')
            * requireSync(this._backing.getCodedHeight(), 'pixelAspectRatio', 'getPixelAspectRatio'), requireSync(this._backing.getSquarePixelHeight(), 'pixelAspectRatio', 'getPixelAspectRatio')
            * requireSync(this._backing.getCodedWidth(), 'pixelAspectRatio', 'getPixelAspectRatio'));
    }
    /** Returns the display width of the track's frames in pixels, after aspect ratio adjustment and rotation. */
    async getDisplayWidth() {
        const metadata = await this._backing.getMetadataDisplayWidth?.();
        if (metadata != null) {
            return metadata;
        }
        const rotation = await this.getRotation();
        return rotation % 180 === 0 ? this.getSquarePixelWidth() : this.getSquarePixelHeight();
    }
    /**
     * The display width of the track's frames in pixels, after aspect ratio adjustment and rotation.
     * @deprecated Use {@link InputVideoTrack.getDisplayWidth} instead.
     */
    get displayWidth() {
        const metadataRaw = this._backing.getMetadataDisplayWidth?.();
        if (metadataRaw !== undefined) {
            const metadata = requireSync(metadataRaw, 'displayWidth', 'getDisplayWidth');
            if (metadata !== null) {
                return metadata;
            }
        }
        const rotation = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .extractRotationFromMatrix */ .vF)(requireSync(this._backing.getTransformationMatrix(), 'displayWidth', 'getDisplayWidth'));
        const value = rotation % 180 === 0
            ? this._backing.getSquarePixelWidth()
            : this._backing.getSquarePixelHeight();
        return requireSync(value, 'displayWidth', 'getDisplayWidth');
    }
    /** Returns the display height of the track's frames in pixels, after aspect ratio adjustment and rotation. */
    async getDisplayHeight() {
        const metadata = await this._backing.getMetadataDisplayHeight?.();
        if (metadata != null) {
            return metadata;
        }
        const rotation = await this.getRotation();
        return rotation % 180 === 0 ? this.getSquarePixelHeight() : this.getSquarePixelWidth();
    }
    /**
     * The display height of the track's frames in pixels, after aspect ratio adjustment and rotation.
     * @deprecated Use {@link InputVideoTrack.getDisplayHeight} instead.
     */
    get displayHeight() {
        const metadataRaw = this._backing.getMetadataDisplayHeight?.();
        if (metadataRaw !== undefined) {
            const metadata = requireSync(metadataRaw, 'displayHeight', 'getDisplayHeight');
            if (metadata !== null) {
                return metadata;
            }
        }
        const rotation = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .extractRotationFromMatrix */ .vF)(requireSync(this._backing.getTransformationMatrix(), 'displayHeight', 'getDisplayHeight'));
        const value = rotation % 180 === 0
            ? this._backing.getSquarePixelHeight()
            : this._backing.getSquarePixelWidth();
        return requireSync(value, 'displayHeight', 'getDisplayHeight');
    }
    /** Returns the color space of the track's samples. */
    async getColorSpace() {
        return this._backing.getColorSpace();
    }
    /** If this method returns true, the track's samples use a high dynamic range (HDR). */
    async hasHighDynamicRange() {
        const colorSpace = await this._backing.getColorSpace();
        // Only the transfer function makes it HDR
        return colorSpace.transfer === 'pq' || colorSpace.transfer === 'hlg';
    }
    /** Checks if this track may contain transparent samples with alpha data. */
    async canBeTransparent() {
        return this._backing.canBeTransparent();
    }
    /**
     * Returns the [decoder configuration](https://www.w3.org/TR/webcodecs/#video-decoder-config) for decoding the
     * track's packets using a [`VideoDecoder`](https://developer.mozilla.org/en-US/docs/Web/API/VideoDecoder). Returns
     * null if the track's codec is unknown.
     */
    async getDecoderConfig() {
        return this._backing.getDecoderConfig();
    }
    async getCodecParameterString() {
        const fromMetadata = await this._backing.getMetadataCodecParameterString?.();
        if (fromMetadata != null) {
            return fromMetadata;
        }
        const decoderConfig = await this._backing.getDecoderConfig();
        return decoderConfig?.codec ?? null;
    }
    async canDecode() {
        try {
            const decoderConfig = await this._backing.getDecoderConfig();
            if (!decoderConfig) {
                return false;
            }
            const codec = await this._backing.getCodec();
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(codec !== null);
            if (_custom_coder_js__WEBPACK_IMPORTED_MODULE_2__/* .customVideoDecoders */ .wb.some(x => x.supports(codec, decoderConfig))) {
                return true;
            }
            if (typeof VideoDecoder === 'undefined') {
                return false;
            }
            const support = await VideoDecoder.isConfigSupported(decoderConfig);
            return support.supported === true;
        }
        catch (error) {
            _logging_js__WEBPACK_IMPORTED_MODULE_3__/* .Logging */ .y._error('Error during decodability check:', error);
            return false;
        }
    }
    async determinePacketType(packet) {
        if (!(packet instanceof _packet_js__WEBPACK_IMPORTED_MODULE_6__/* .EncodedPacket */ .Z)) {
            throw new TypeError('packet must be an EncodedPacket.');
        }
        if (packet.isMetadataOnly) {
            throw new TypeError('packet must not be metadata-only to determine its type.');
        }
        const codec = await this.getCodec();
        if (codec === null) {
            return null;
        }
        const decoderConfig = await this.getDecoderConfig();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(decoderConfig);
        return (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .determineVideoPacketType */ .PR)(codec, decoderConfig, packet.data);
    }
    /**
     * Computes frame rate metrics for this video track, i.e. estimates the video's frame rate. Frame rate is never
     * determined from file metadata (which is unreliable) but is always deduced directly from the actual frame
     * timestamps.
     */
    async computeFrameRateMetrics(options = {}) {
        if (!options || typeof options !== 'object') {
            throw new TypeError('options must be an object.');
        }
        if (options.targetPacketCount !== undefined
            && (!(0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isNumber */ .Et)(options.targetPacketCount) || options.targetPacketCount < 0)) {
            throw new TypeError('options.targetPacketCount must be a non-negative number.');
        }
        const timeResolution = await this.getTimeResolution();
        const targetPacketCount = options.targetPacketCount ?? 256;
        const sink = new _media_sink_js__WEBPACK_IMPORTED_MODULE_4__/* .EncodedPacketSink */ .kQ(this);
        const timestamps = [];
        let maxTimestamp = -Infinity;
        let probedPacketCount = 0;
        for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true })) {
            if (timestamps.length >= targetPacketCount
                // Needed for out-of-presentation-order packets.
                && packet.timestamp >= maxTimestamp) {
                break;
            }
            timestamps.push(packet.timestamp);
            maxTimestamp = Math.max(maxTimestamp, packet.timestamp);
            probedPacketCount++;
        }
        const ticks = new Float64Array(timestamps.length);
        for (let i = 0; i < timestamps.length; i++) {
            ticks[i] = Math.round(timestamps[i] * timeResolution);
        }
        ticks.sort();
        // Deduplicate in-place; only ticks[0..n) remains active.
        let n = 1;
        for (let i = 1; i < ticks.length; i++) {
            if (ticks[i] !== ticks[n - 1]) {
                ticks[n++] = ticks[i];
            }
        }
        if (n < 2) {
            return {
                underlyingFrameRate: null,
                bestGuessFrameRate: timeResolution,
                minFrameRate: timeResolution,
                maxFrameRate: timeResolution,
                averageFrameRate: timeResolution,
                medianFrameRate: timeResolution,
                frameRateIsConstant: true,
                probedPacketCount,
            };
        }
        const activeTicks = ticks.subarray(0, n);
        const underlyingFrameRate = findUnderlyingFrameRate(activeTicks, timeResolution);
        // If an underlying frame rate exists, differences are expressed in inferred frame intervals. Otherwise they
        // remain raw timestamp ticks.
        const unitRate = underlyingFrameRate ?? timeResolution;
        const ticksPerFrame = underlyingFrameRate !== null
            ? timeResolution / underlyingFrameRate
            : null;
        const histogram = new Map();
        let minDifference = Infinity;
        let maxDifference = -Infinity;
        let totalDifference = 0;
        for (let i = 1; i < n; i++) {
            const tickDifference = activeTicks[i] - activeTicks[i - 1];
            const difference = ticksPerFrame !== null
                ? Math.max(1, Math.round(tickDifference / ticksPerFrame))
                : tickDifference;
            histogram.set(difference, (histogram.get(difference) ?? 0) + 1);
            minDifference = Math.min(minDifference, difference);
            maxDifference = Math.max(maxDifference, difference);
            totalDifference += difference;
        }
        const differenceCount = n - 1;
        // Get the two middle differences so the even-sized case has a true median.
        const sortedDifferences = [...histogram.keys()].sort((a, b) => a - b);
        const middleA = (differenceCount - 1) >> 1;
        const middleB = differenceCount >> 1;
        let medianDifferenceA = 0;
        let medianDifferenceB = 0;
        let cumulativeCount = 0;
        for (const difference of sortedDifferences) {
            cumulativeCount += histogram.get(difference);
            if (medianDifferenceA === 0 && cumulativeCount > middleA) {
                medianDifferenceA = difference;
            }
            if (cumulativeCount > middleB) {
                medianDifferenceB = difference;
                break;
            }
        }
        // Median is defined over instantaneous frame rates, not durations.
        const medianFrameRate = (unitRate / medianDifferenceA
            + unitRate / medianDifferenceB) / 2;
        return {
            underlyingFrameRate,
            bestGuessFrameRate: underlyingFrameRate !== null
                ? underlyingFrameRate
                : getBestGuessFrameRate(medianFrameRate),
            minFrameRate: unitRate / maxDifference,
            maxFrameRate: unitRate / minDifference,
            averageFrameRate: unitRate * differenceCount / totalDifference,
            medianFrameRate,
            frameRateIsConstant: underlyingFrameRate !== null
                && minDifference === 1
                && maxDifference === 1,
            probedPacketCount,
        };
    }
}
const toPixelAspectRatio = (num, den) => {
    if (num === 0 || den === 0) {
        // Can kick if dimensions are zero, so just return square pixels
        return { num: 1, den: 1 };
    }
    return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .simplifyRational */ .Yf)({ num, den });
};
/**
 * Represents an audio track in an input file.
 * @group Input files & tracks
 * @public
 */
class InputAudioTrack extends InputTrack {
    /** @internal */
    constructor(input, backing) {
        super(input, backing);
    }
    get type() {
        return 'audio';
    }
    /** The codec of the track's packets. */
    async getCodec() {
        return this._backing.getCodec();
    }
    /**
     * The codec of the track's packets.
     * @deprecated Use {@link InputAudioTrack.getCodec} instead.
     */
    get codec() {
        return requireSync(this._backing.getCodec(), 'codec', 'getCodec');
    }
    async hasOnlyKeyPackets() {
        const codec = await this._backing.getCodec();
        return (await this._backing.getHasOnlyKeyPackets?.())
            ?? (codec === null || !_codec_js__WEBPACK_IMPORTED_MODULE_0__/* .AUDIO_CODECS_WITH_DELTA_PACKETS */ .rp.includes(codec));
    }
    /** Returns the number of audio channels in the track. */
    async getNumberOfChannels() {
        return this._backing.getNumberOfChannels();
    }
    /**
     * The number of audio channels in the track.
     * @deprecated Use {@link InputAudioTrack.getNumberOfChannels} instead.
     */
    get numberOfChannels() {
        return requireSync(this._backing.getNumberOfChannels(), 'numberOfChannels', 'getNumberOfChannels');
    }
    /** Returns the track's audio sample rate in hertz. */
    async getSampleRate() {
        return this._backing.getSampleRate();
    }
    /**
     * The track's audio sample rate in hertz.
     * @deprecated Use {@link InputAudioTrack.getSampleRate} instead.
     */
    get sampleRate() {
        return requireSync(this._backing.getSampleRate(), 'sampleRate', 'getSampleRate');
    }
    /**
     * Returns the [decoder configuration](https://www.w3.org/TR/webcodecs/#audio-decoder-config) for decoding the
     * track's packets using an [`AudioDecoder`](https://developer.mozilla.org/en-US/docs/Web/API/AudioDecoder). Returns
     * null if the track's codec is unknown.
     */
    async getDecoderConfig() {
        return this._backing.getDecoderConfig();
    }
    async getCodecParameterString() {
        const fromMetadata = await this._backing.getMetadataCodecParameterString?.();
        if (fromMetadata != null) {
            return fromMetadata;
        }
        const decoderConfig = await this._backing.getDecoderConfig();
        return decoderConfig?.codec ?? null;
    }
    /**
     * Returns the decoder pre-roll duration for this track. It specifies how far ahead of any given timestamp,
     * in seconds, decoding must start so that the audio at that timestamp comes out correctly and the codec state has
     * properly converged. Returns `null` if the track's codec is unknown.
     */
    async getPreRollDuration() {
        const codec = await this._backing.getCodec();
        if (codec === null) {
            return null;
        }
        const decoderConfig = await this._backing.getDecoderConfig();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(decoderConfig);
        return (0,_codec_js__WEBPACK_IMPORTED_MODULE_0__/* .getAudioPreRollDuration */ .$c)(codec, decoderConfig);
    }
    async canDecode() {
        try {
            const decoderConfig = await this._backing.getDecoderConfig();
            if (!decoderConfig) {
                return false;
            }
            const codec = await this._backing.getCodec();
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(codec !== null);
            if (_custom_coder_js__WEBPACK_IMPORTED_MODULE_2__/* .customAudioDecoders */ .zx.some(x => x.supports(codec, decoderConfig))) {
                return true;
            }
            if (_codec_js__WEBPACK_IMPORTED_MODULE_0__/* .PCM_AUDIO_CODECS */ .Wq.includes(decoderConfig.codec)) {
                return true; // Since we decode it ourselves
            }
            else {
                if (typeof AudioDecoder === 'undefined') {
                    return false;
                }
                const support = await AudioDecoder.isConfigSupported(decoderConfig);
                return support.supported === true;
            }
        }
        catch (error) {
            _logging_js__WEBPACK_IMPORTED_MODULE_3__/* .Logging */ .y._error('Error during decodability check:', error);
            return false;
        }
    }
    async determinePacketType(packet) {
        if (!(packet instanceof _packet_js__WEBPACK_IMPORTED_MODULE_6__/* .EncodedPacket */ .Z)) {
            throw new TypeError('packet must be an EncodedPacket.');
        }
        if (packet.isMetadataOnly) {
            throw new TypeError('packet must not be metadata-only to determine its type.');
        }
        const codec = await this.getCodec();
        if (codec === null) {
            return null;
        }
        return (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .determineAudioPacketType */ .Qb)(codec, packet.data);
    }
}
/**
 * Helper function for use in {@link InputTrackQuery.sortBy}, used to describe sorting tracks by a numeric property in
 * ascending order. `null` and `undefined` are accepted too and are last in the order (sorted to the end).
 *
 * @group Input files & tracks
 * @public
 */
const asc = (value) => {
    return value ?? Infinity; // nulls and undefined last
};
/**
 * Helper function for use in {@link InputTrackQuery.sortBy}, used to describe sorting tracks by a numeric property in
 * descending order. `null` and `undefined` are accepted too and are last in the order (sorted to the end).
 *
 * @group Input files & tracks
 * @public
 */
const desc = (value) => {
    return -(value ?? -Infinity); // nulls and undefined last
};
/**
 * Helper function for use in {@link InputTrackQuery.sortBy}, used to sort tracks by boolean properties. `true` is
 * sorted to the start, `false` to the end. Useful for expressing soft preferences (e.g., "I'd prefer 1080p, but other
 * resolutions are fine too") as opposed to {@link InputTrackQuery.filter} which expresses hard requirements for
 * tracks.
 *
 * @group Input files & tracks
 * @public
 */
const prefer = (value) => {
    return -value;
};
const toValidatedInputTrackQuery = (query) => {
    if (typeof query !== 'object' || !query) {
        throw new TypeError('query must be an object.');
    }
    if (query.filter !== undefined && typeof query.filter !== 'function') {
        throw new TypeError('query.filter, when provided, must be a function.');
    }
    if (query.sortBy !== undefined && typeof query.sortBy !== 'function') {
        throw new TypeError('query.sortBy, when provided, must be a function.');
    }
    // Instead of validating the return types of the functions everywhere the query is used, simply return a new query
    // which wraps the old one while validating it.
    return {
        filter: query.filter
            ? (track) => {
                const handle = (bool) => {
                    if (typeof bool !== 'boolean') {
                        throw new TypeError('query.filter must return or resolve to a boolean.');
                    }
                    return bool;
                };
                const result = query.filter(track);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(result)) {
                    return result.then(handle);
                }
                else {
                    return handle(result);
                }
            }
            : undefined,
        sortBy: query.sortBy
            ? (track) => {
                const handle = (value) => {
                    if (typeof value !== 'number'
                        && (!Array.isArray(value) || !value.every(x => typeof x === 'number'))) {
                        throw new TypeError('query.sortBy must return or resolve to a number or an array of numbers.');
                    }
                    return value;
                };
                const result = query.sortBy(track);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(result)) {
                    return result.then(handle);
                }
                else {
                    return handle(result);
                }
            }
            : undefined,
    };
};
const mergeInputTrackQueries = (queryA, queryB) => {
    return {
        filter: queryA?.filter || queryB?.filter
            ? (track) => {
                const resultA = queryA?.filter?.(track) ?? true;
                const handleResultA = (resultA) => {
                    if (resultA === false) {
                        return false;
                    }
                    return queryB?.filter?.(track) ?? true;
                };
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(resultA)) {
                    return resultA.then(handleResultA);
                }
                else {
                    return handleResultA(resultA);
                }
            }
            : undefined,
        sortBy: queryA?.sortBy || queryB?.sortBy
            ? (track) => {
                const resultA = queryA?.sortBy?.(track) ?? [];
                const resultB = queryB?.sortBy?.(track) ?? [];
                const join = (resultA, resultB) => {
                    return [
                        ...(Array.isArray(resultA) ? resultA : [resultA]),
                        ...(Array.isArray(resultB) ? resultB : [resultB]),
                    ];
                };
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(resultA) || (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(resultB)) {
                    return Promise.all([resultA, resultB]).then(([resultA, resultB]) => {
                        return join(resultA, resultB);
                    });
                }
                else {
                    return join(resultA, resultB);
                }
            }
            : undefined,
    };
};
const queryInputTracks = async (tracks, query) => {
    let matched = tracks;
    if (query?.filter) {
        const filterMatches = tracks.map(t => query.filter(t));
        const hasAsyncFilter = filterMatches.some(x => (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(x));
        if (hasAsyncFilter) {
            // eslint-disable-next-line @typescript-eslint/await-thenable
            const resolvedFilterMatches = await Promise.all(filterMatches);
            matched = tracks.filter((_, i) => resolvedFilterMatches[i]);
        }
        else {
            matched = tracks.filter((_, i) => filterMatches[i]);
        }
    }
    if (!query?.sortBy) {
        return matched;
    }
    const sortValues = matched.map(t => query.sortBy(t));
    const hasAsyncSort = sortValues.some(x => (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(x));
    const resolvedSortValues = hasAsyncSort
        // eslint-disable-next-line @typescript-eslint/await-thenable
        ? await Promise.all(sortValues)
        : sortValues;
    return matched
        .map((track, i) => ({ track, sortValue: resolvedSortValues[i] }))
        .sort((a, b) => {
        const aValues = Array.isArray(a.sortValue) ? a.sortValue : [a.sortValue];
        const bValues = Array.isArray(b.sortValue) ? b.sortValue : [b.sortValue];
        const maxLength = Math.max(aValues.length, bValues.length);
        for (let i = 0; i < maxLength; i++) {
            const aValue = aValues[i] ?? 0;
            const bValue = bValues[i] ?? 0;
            if (aValue === bValue) {
                continue;
            }
            return aValue - bValue;
        }
        return 0;
    })
        .map(x => x.track);
};
/**
 * Estimates the underlying CFR-like frame rate from timestamp deltas.
 *
 * Each delta is modeled as an integer multiple of one frame period, allowing dropped frames and a small number of
 * malformed timestamps.
 */
const findUnderlyingFrameRate = (ticks, resolution) => {
    const MAX_DENOMINATOR = 1_000_000;
    const MIN_INLIER_RATIO = 0.98;
    const DELTA_TOLERANCE = 1 + 1e-9;
    const MAX_EFFECTIVE_FRAME_SPAN = 1000;
    const KNOWN_FRAME_RATES = [
        12,
        15,
        20,
        24000 / 1001,
        24,
        25,
        30000 / 1001,
        30,
        48,
        50,
        60000 / 1001,
        60,
        100,
        120000 / 1001,
        120,
        144,
        240,
    ];
    if (ticks.length < 2) {
        return null;
    }
    const gaps = new Float64Array(ticks.length - 1);
    for (let i = 1; i < ticks.length; i++) {
        const gap = ticks[i] - ticks[i - 1];
        if (!(gap > 0)) {
            return null;
        }
        gaps[i - 1] = gap;
    }
    // Start near the low end so dropped frames don't inflate the estimate, without letting one anomalously short gap
    // determine it.
    const sortedGaps = gaps.slice();
    sortedGaps.sort();
    let period = sortedGaps[Math.floor(sortedGaps.length * 0.05)];
    // The period estimate is only accurate to about a tick across the frames it was measured over, and that error adds
    // up for each frame a gap spans. Ignoring it turns gaps with a tick of jitter into outliers, biasing the estimate.
    let periodUncertainty = 1;
    // Repeatedly infer how many frame periods each gap spans and refine the underlying period from the locally
    // consistent gaps.
    for (let iteration = 0; iteration < 6; iteration++) {
        let totalTicks = 0;
        let totalFrames = 0;
        for (const gap of gaps) {
            const multiple = Math.max(1, Math.round(gap / period));
            if (Math.abs(gap - multiple * period) >= DELTA_TOLERANCE + multiple * periodUncertainty) {
                continue;
            }
            totalTicks += gap;
            totalFrames += multiple;
        }
        if (totalFrames === 0) {
            return null;
        }
        const refinedPeriod = totalTicks / totalFrames;
        periodUncertainty = 1 / Math.min(totalFrames, MAX_EFFECTIVE_FRAME_SPAN);
        if (Math.abs(refinedPeriod - period)
            <= 1e-12 * Math.max(1, period)) {
            period = refinedPeriod;
            break;
        }
        period = refinedPeriod;
    }
    let inlierCount = 0;
    let totalTicks = 0;
    let totalFrames = 0;
    for (const gap of gaps) {
        const multiple = Math.max(1, Math.round(gap / period));
        if (Math.abs(gap - multiple * period) >= DELTA_TOLERANCE + multiple * periodUncertainty) {
            continue;
        }
        inlierCount++;
        totalTicks += gap;
        totalFrames += multiple;
    }
    if (inlierCount / gaps.length < MIN_INLIER_RATIO) {
        return null;
    }
    period = totalTicks / totalFrames;
    // Don't let arbitrarily long files force arbitrarily precise rational reconstruction from microscopic clock drift.
    const uncertainty = 1 / Math.min(totalFrames, MAX_EFFECTIVE_FRAME_SPAN);
    const periodLo = Math.max(Number.EPSILON, period - uncertainty);
    const periodHi = period + uncertainty;
    const fpsLo = resolution / periodHi;
    const fpsHi = resolution / periodLo;
    const fittedFps = resolution / period;
    // Prefer established frame rates when they're supported by the measured interval. If several fit, use the one
    // closest to the measured cadence.
    let fps = null;
    let bestKnownError = Infinity;
    for (const candidate of KNOWN_FRAME_RATES) {
        if (candidate < fpsLo || candidate > fpsHi) {
            continue;
        }
        const error = Math.abs(candidate / fittedFps - 1);
        if (error < bestKnownError) {
            fps = candidate;
            bestKnownError = error;
        }
    }
    if (fps === null) {
        // Otherwise, the natural fraction may be simpler either as FPS or as ticks/frame.
        const periodFraction = simplestFractionBetween(periodLo, periodHi, MAX_DENOMINATOR);
        const fpsFraction = simplestFractionBetween(fpsLo, fpsHi, MAX_DENOMINATOR);
        if (fpsFraction
            && (!periodFraction
                || fpsFraction.den < periodFraction.den
                || (fpsFraction.den === periodFraction.den
                    && fpsFraction.num <= periodFraction.num))) {
            fps = fpsFraction.num / fpsFraction.den;
        }
        else if (periodFraction) {
            fps = resolution * periodFraction.den / periodFraction.num;
        }
        else {
            return null;
        }
    }
    // Make sure the chosen rate still explains the deltas.
    const finalPeriod = resolution / fps;
    let finalInlierCount = 0;
    for (const gap of gaps) {
        const multiple = Math.max(1, Math.round(gap / finalPeriod));
        if (Math.abs(gap - multiple * finalPeriod)
            < DELTA_TOLERANCE) {
            finalInlierCount++;
        }
    }
    if (finalInlierCount / gaps.length < MIN_INLIER_RATIO) {
        return null;
    }
    return fps;
};
const simplestFractionBetween = (lo, hi, maxDenominator) => {
    for (let den = 1; den <= maxDenominator; den++) {
        const num = Math.floor(lo * den) + 1;
        if (num / den < hi) {
            return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .simplifyRational */ .Yf)({ num, den });
        }
    }
    return null;
};
const getBestGuessFrameRate = (frameRate) => {
    const SPECIAL_FRAME_RATES = [
        24 / 1.001,
        30 / 1.001,
        60 / 1.001,
        120 / 1.001,
    ];
    const COMMON_FRAME_RATES = [
        12,
        15,
        20,
        24,
        25,
        30,
        48,
        50,
        60,
        100,
        120,
        144,
        240,
    ];
    const SPECIAL_TOLERANCE = 0.0005;
    const COMMON_TOLERANCE = 0.025;
    for (const candidate of SPECIAL_FRAME_RATES) {
        if (Math.abs(candidate / frameRate - 1) <= SPECIAL_TOLERANCE) {
            return candidate;
        }
    }
    let best = frameRate;
    let bestError = Infinity;
    for (const candidate of COMMON_FRAME_RATES) {
        const error = Math.abs(candidate / frameRate - 1);
        if (error <= COMMON_TOLERANCE && error < bestError) {
            best = candidate;
            bestError = error;
        }
    }
    return best;
};


/***/ },

/***/ 8416
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Ng: () => (/* binding */ ENCRYPTION_KEY_CACHE_GROUP),
/* harmony export */   QO: () => (/* binding */ InputDisposedError),
/* harmony export */   pd: () => (/* binding */ Input)
/* harmony export */ });
/* unused harmony exports DEFAULT_SOURCE_CACHE_GROUP, UnsupportedInputFormatError */
/* harmony import */ var _input_format_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(554);
/* harmony import */ var _input_track_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(3882);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5305);
/* harmony import */ var _source_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(7359);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */





(0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .polyfillSymbolDispose */ .XQ)();
const DEFAULT_SOURCE_CACHE_GROUP = 1;
const ENCRYPTION_KEY_CACHE_GROUP = 2;
/**
 * Represents input media, backed by a single file or multiple files depending on the format.
 *
 * This is the root object from which all media read operations start.
 * @group Input files & tracks
 * @public
 */
class Input extends _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .EventEmitter */ .bk {
    /** True if the input has been disposed. */
    get disposed() {
        return this._disposed;
    }
    /**
     * Creates a new input file from the specified options. No reading operations will be performed until methods are
     * called on this instance.
     */
    constructor(options) {
        super();
        /** @internal */
        this._demuxerPromise = null;
        /** @internal */
        this._format = null;
        /** @internal */
        this._trackBackingsCache = null;
        /** @internal */
        this._backingToTrack = new Map();
        /** @internal */
        this._disposed = false;
        /** @internal */
        this._nextSourceCacheAge = 0;
        /** @internal */
        this._sourceRefs = [];
        /** @internal */
        this._sourceCache = [];
        /** @internal */
        this._sourceCachePromises = [];
        /** @internal */
        this._onFormatDetermined = null;
        if (!options || typeof options !== 'object') {
            throw new TypeError('options must be an object.');
        }
        if (!Array.isArray(options.formats) || options.formats.some(x => !(x instanceof _input_format_js__WEBPACK_IMPORTED_MODULE_0__/* .InputFormat */ .CW))) {
            throw new TypeError('options.formats must be an array of InputFormat.');
        }
        if (!(options.source instanceof _source_js__WEBPACK_IMPORTED_MODULE_4__/* .Source */ .kL || options.source instanceof _source_js__WEBPACK_IMPORTED_MODULE_4__/* .SourceRef */ .Fy)) {
            throw new TypeError('options.source must be a Source or SourceRef.');
        }
        if (options.source instanceof _source_js__WEBPACK_IMPORTED_MODULE_4__/* .Source */ .kL && options.source._disposed) {
            throw new TypeError('options.source must not be a disposed Source.');
        }
        if (options.initInput !== undefined && !(options.initInput instanceof Input)) {
            throw new TypeError('options.initInput, when provided, must be an Input.');
        }
        if (options.formatOptions !== undefined) {
            (0,_input_format_js__WEBPACK_IMPORTED_MODULE_0__/* .validateInputFormatOptions */ .Gu)(options.formatOptions, 'formatOptions');
        }
        this._formats = options.formats;
        this._initInput = options.initInput ?? null;
        this._formatOptions = options.formatOptions ?? {};
        if (options.source instanceof _source_js__WEBPACK_IMPORTED_MODULE_4__/* .Source */ .kL) {
            this._rootRef = options.source.ref();
        }
        else {
            this._rootRef = options.source;
        }
        this._sourceRefs.push(this._rootRef);
    }
    /** @internal */
    get _rootSource() {
        if (this._disposed) {
            throw new InputDisposedError();
        }
        return this._rootRef.source;
    }
    /** @internal */
    async _getSourceUncached(request) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this._rootSource instanceof _source_js__WEBPACK_IMPORTED_MODULE_4__/* .PathedSource */ .QI);
        const ref = await this._rootSource._resolveRequest(request);
        this._emit('source', { source: ref.source, request, isRoot: request.isRoot });
        return ref;
    }
    /** @internal */
    _getSourceCached(request, cacheGroup = DEFAULT_SOURCE_CACHE_GROUP) {
        const cachedEntry = this._sourceCache.find(x => x.cacheGroup === cacheGroup && (0,_source_js__WEBPACK_IMPORTED_MODULE_4__/* .sourceRequestsAreEqual */ .SM)(x.request, request));
        if (cachedEntry) {
            cachedEntry.age = this._nextSourceCacheAge++;
            return Promise.resolve(cachedEntry.sourceRef.source.ref());
        }
        const cachedPromiseEntry = this._sourceCachePromises.find(x => x.cacheGroup === cacheGroup && (0,_source_js__WEBPACK_IMPORTED_MODULE_4__/* .sourceRequestsAreEqual */ .SM)(x.request, request));
        if (cachedPromiseEntry) {
            return cachedPromiseEntry.promise.then(x => x.sourceRef.source.ref());
        }
        const promise = (async () => {
            let sourceRef;
            try {
                sourceRef = await this._getSourceUncached(request);
            }
            finally {
                // Also on failure, so that later requests for this source can try again
                const promiseIndex = this._sourceCachePromises.findIndex(x => x.request === request);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(promiseIndex !== -1);
                this._sourceCachePromises.splice(promiseIndex, 1);
            }
            if (this._disposed) {
                sourceRef.free();
                throw new InputDisposedError();
            }
            const MAX_SOURCE_CACHE_SIZE = 4;
            const count = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .arrayCount */ .v$)(this._sourceCache, x => x.cacheGroup === cacheGroup && x.sourceRef.source._refCount === 1);
            if (count >= MAX_SOURCE_CACHE_SIZE) {
                const minAgeIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .arrayArgmin */ .Yg)(this._sourceCache, x => x.cacheGroup === cacheGroup && x.sourceRef.source._refCount === 1 ? x.age : Infinity);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(minAgeIndex !== -1);
                const entry = this._sourceCache[minAgeIndex];
                this._sourceCache.splice(minAgeIndex, 1);
                entry.sourceRef.free();
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .removeItem */ .Ai)(this._sourceRefs, entry.sourceRef);
            }
            this._sourceRefs.push(sourceRef);
            const cacheEntry = {
                request,
                sourceRef,
                age: this._nextSourceCacheAge++,
                cacheGroup,
            };
            return cacheEntry;
        })();
        this._sourceCachePromises.push({
            request,
            cacheGroup,
            promise,
        });
        return promise.then((entry) => {
            const ref = entry.sourceRef.source.ref();
            // We need to add it to the cache this late to avoid the ref being freed prematurely due to race conditions
            this._sourceCache.push(entry);
            return ref;
        });
    }
    /** @internal */
    _getDemuxer() {
        return this._demuxerPromise ??= (async () => {
            this._reader = new _reader_js__WEBPACK_IMPORTED_MODULE_3__/* .Reader */ .mP(this._rootSource);
            this._emit('source', { source: this._rootSource, request: null, isRoot: true });
            // The format whose data starts earliest wins
            let bestFormat = null;
            let bestMatchPosition = Infinity;
            for (const format of this._formats) {
                const matchPosition = await format._getMatchPosition(this);
                if (matchPosition !== null && matchPosition < bestMatchPosition) {
                    bestFormat = format;
                    bestMatchPosition = matchPosition;
                    if (matchPosition === 0) {
                        break; // Nothing can beat this
                    }
                }
            }
            if (!bestFormat) {
                throw new UnsupportedInputFormatError();
            }
            this._format = bestFormat;
            this._onFormatDetermined?.(bestFormat);
            return bestFormat._createDemuxer(this);
        })();
    }
    /**
     * Returns the source from which this input file reads data for the root path.
     */
    get source() {
        return this._rootSource;
    }
    /**
     * Returns the format of the input file. You can compare this result directly to the {@link InputFormat} singletons
     * or use `instanceof` checks for subset-aware logic (for example, `format instanceof MatroskaInputFormat` is true
     * for both MKV and WebM).
     */
    async getFormat() {
        await this._getDemuxer();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this._format);
        return this._format;
    }
    /** Returns `true` if the format of the input file is known and the file can be read, `false` otherwise. */
    async canRead() {
        try {
            await this._getDemuxer();
            return true;
        }
        catch (error) {
            if (error instanceof UnsupportedInputFormatError) {
                return false;
            }
            throw error;
        }
    }
    /**
     * Returns the timestamp at which the input file starts. More precisely, returns the smallest starting timestamp
     * among all tracks.
     *
     * Optionally, you can pass in the list of tracks for which you want to compute the starting timestamp.
     *
     * Note that this method is potentially expensive for inputs with many tracks (such as HLS manifests), since it
     * probes every track.
     */
    async getFirstTimestamp(tracks) {
        tracks ??= await this.getTracks();
        const filtered = tracks.filter(x => x !== null);
        if (filtered.length === 0) {
            return 0;
        }
        // Only count the timestamps of tracks that have at least one packet
        const firstTimestamps = await Promise.all(filtered.map(x => x.getFirstTimestampOrNull()));
        const result = Math.min(...firstTimestamps.map(x => x ?? Infinity));
        return result === Infinity ? 0 : result;
    }
    /**
     * Computes the duration of the input file, in seconds. More precisely, returns the largest end timestamp among
     * all tracks.
     *
     * Optionally, you can pass in the list of tracks for which you want to compute the duration.
     *
     * This method can be potentially expensive depending on the underlying file format, because it returns the most
     * accurate duration possible and must check all tracks. Use {@link Input.getDurationFromMetadata} for a faster but
     * less accurate estimate of duration.
     *
     * By default, when any track in the underlying media is live, this method will only resolve once the live stream
     * ends. If you want to query the current duration of the media, set {@link PacketRetrievalOptions.skipLiveWait}
     * to `true` in the options.
     */
    async computeDuration(tracks, options) {
        tracks ??= await this.getTracks();
        const filtered = tracks.filter(x => x !== null);
        if (filtered.length === 0) {
            return 0;
        }
        // Only count the durations of tracks that have at least one packet
        const tracksDurations = await Promise.all(filtered.map(x => x.computeDurationOrNull(options)));
        const result = Math.max(...tracksDurations.map(x => x ?? -Infinity));
        return result === -Infinity ? 0 : result;
    }
    /**
     * Gets the duration (end timestamp) in seconds of the input file from metadata stored in the file. This value may
     * be approximate or diverge from the actual, precise duration returned by `.computeDuration()`, but compared to
     * that method, this method is cheaper. When the duration cannot be determined from the file metadata, `null`
     * is returned.
     *
     * Optionally, you can pass in the list of tracks for which you want to get the duration from metadata.
     *
     * By default, when the underlying media is live, this method will only resolve once the live stream
     * ends. If you want to query the current duration of the media, set
     * {@link DurationMetadataRequestOptions.skipLiveWait} to `true` in the options.
     */
    async getDurationFromMetadata(tracks, options) {
        tracks ??= await this.getTracks();
        const filtered = tracks.filter(x => x !== null);
        const tracksDurations = await Promise.all(filtered.map(x => x.getDurationFromMetadata(options)));
        const nonNullDurations = tracksDurations.filter(x => x !== null);
        if (nonNullDurations.length === 0) {
            return null;
        }
        return Math.max(...nonNullDurations);
    }
    /**
     * Returns the list of all tracks of this input file in the order in which they appear in the file. An optional
     * query can be provided.
     */
    async getTracks(query) {
        query &&= (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .toValidatedInputTrackQuery */ .vo)(query);
        const backings = await this._getTrackBackings();
        const tracks = backings.map(backing => this._wrapBackingAsTrack(backing));
        return (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .queryInputTracks */ .NY)(tracks, query);
    }
    /** Returns the list of all video tracks of this input file. An optional query can be provided. */
    async getVideoTracks(query) {
        query &&= (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .toValidatedInputTrackQuery */ .vo)(query);
        const tracks = await this.getTracks();
        const videoTracks = tracks.filter((x) => x.isVideoTrack());
        return (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .queryInputTracks */ .NY)(videoTracks, query);
    }
    /** Returns the list of all audio tracks of this input file. An optional query can be provided. */
    async getAudioTracks(query) {
        query &&= (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .toValidatedInputTrackQuery */ .vo)(query);
        const tracks = await this.getTracks();
        const audioTracks = tracks.filter((x) => x.isAudioTrack());
        return (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .queryInputTracks */ .NY)(audioTracks, query);
    }
    /**
     * Returns the primary video track of this input file, or null if there are no video tracks.
     *
     * Multiple factors determine which track is considered primary, including its position in the file, disposition,
     * bitrate (higher bitrate is preferred), and if it can be paired with an audio track.
     */
    async getPrimaryVideoTrack(query) {
        query &&= (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .toValidatedInputTrackQuery */ .vo)(query);
        const merged = (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .mergeInputTrackQueries */ .Uj)(query, {
            sortBy: async (t) => [
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .prefer */ .D8)((await t.getDisposition()).default),
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .prefer */ .D8)(await t.hasPairableAudioTrack()),
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .prefer */ .D8)(!(await t.hasOnlyKeyPackets())),
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .desc */ .i8)(await t.getBitrate()),
            ],
        });
        const sorted = await this.getVideoTracks(merged);
        return sorted[0] ?? null;
    }
    /**
     * Returns the primary audio track of this input file, or null if there are no audio tracks.
     *
     * Multiple factors determine which track is considered primary, including its position in the file, disposition,
     * bitrate (higher bitrate is preferred), and if it can be paired with the primary video track.
     */
    async getPrimaryAudioTrack(query) {
        query &&= (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .toValidatedInputTrackQuery */ .vo)(query);
        const primaryVideoTrack = await this.getPrimaryVideoTrack();
        const merged = (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .mergeInputTrackQueries */ .Uj)(query, {
            sortBy: async (t) => [
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .prefer */ .D8)(!primaryVideoTrack || t.canBePairedWith(primaryVideoTrack)),
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .prefer */ .D8)((await t.getDisposition()).default),
                (0,_input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .desc */ .i8)(await t.getBitrate()),
            ],
        });
        const sorted = await this.getAudioTracks(merged);
        return sorted[0] ?? null;
    }
    /** @internal */
    async _getTrackBackings() {
        const demuxer = await this._getDemuxer();
        return this._trackBackingsCache ??= await demuxer.getTrackBackings();
    }
    /** @internal */
    _wrapBackingAsTrack(backing) {
        const existing = this._backingToTrack.get(backing);
        if (existing) {
            return existing;
        }
        const type = backing.getType();
        const track = type === 'video'
            ? new _input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .InputVideoTrack */ .N0(this, backing)
            : new _input_track_js__WEBPACK_IMPORTED_MODULE_1__/* .InputAudioTrack */ .Yi(this, backing);
        this._backingToTrack.set(backing, track);
        return track;
    }
    /** Returns the full MIME type of this input file, including track codecs. */
    async getMimeType() {
        const demuxer = await this._getDemuxer();
        return demuxer.getMimeType();
    }
    /**
     * Returns descriptive metadata tags about the media file, such as title, author, date, cover art, or other
     * attached files.
     */
    async getMetadataTags() {
        const demuxer = await this._getDemuxer();
        return demuxer.getMetadataTags();
    }
    /**
     * Disposes this input and frees connected resources. When an input is disposed, ongoing read operations will be
     * canceled, all future read operations will fail, any open decoders will be closed, and all ongoing media sink
     * operations will be canceled. Disallowed and canceled operations will throw an {@link InputDisposedError}.
     *
     * You are expected not to use an input after disposing it. While some operations may still work, it is not
     * specified and may change in any future update.
     */
    dispose() {
        if (this._disposed) {
            return;
        }
        this._disposed = true;
        for (const ref of this._sourceRefs) {
            ref.free();
        }
        this._sourceRefs.length = 0;
        this._sourceCache.length = 0;
        if (this._demuxerPromise) {
            // The demuxer promise may already be rejected after failed format detection.
            void this._demuxerPromise
                .then(demuxer => demuxer.dispose())
                .catch(() => { });
        }
    }
    /**
     * Calls `.dispose()` on the input, implementing the `Disposable` interface for use with
     * JavaScript Explicit Resource Management features.
     */
    [Symbol.dispose]() {
        this.dispose();
    }
}
/**
 * Thrown when trying to operate on an input that has an unsupported or unrecognizable format.
 * @group Input files & tracks
 * @public
 */
class UnsupportedInputFormatError extends Error {
    /** Creates a new {@link UnsupportedInputFormatError}. */
    constructor(message = 'Input has an unsupported or unrecognizable format.') {
        super(message);
        this.name = 'UnsupportedInputFormatError';
    }
}
/**
 * Thrown when an operation was prevented because the corresponding {@link Input} has been disposed.
 * @group Input files & tracks
 * @public
 */
class InputDisposedError extends Error {
    /** Creates a new {@link InputDisposedError}. */
    constructor(message = 'Input has been disposed.') {
        super(message);
        this.name = 'InputDisposedError';
    }
}


/***/ },

/***/ 3082
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   T: () => (/* binding */ IsobmffDemuxer)
/* harmony export */ });
/* harmony import */ var _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(6713);
/* harmony import */ var _codec_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4998);
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(9695);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(4020);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(5098);
/* harmony import */ var _isobmff_misc_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(64);
/* harmony import */ var _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(5839);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(5305);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_9__ = __webpack_require__(5607);
/* harmony import */ var _shared_ac3_misc_js__WEBPACK_IMPORTED_MODULE_10__ = __webpack_require__(5019);
/* harmony import */ var _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_11__ = __webpack_require__(8136);
/* harmony import */ var _aes_js__WEBPACK_IMPORTED_MODULE_12__ = __webpack_require__(2455);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_13__ = __webpack_require__(2641);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */














const TRUEHD_CHANNEL_ASSIGNMENT_COUNTS = [2, 1, 1, 2, 2, 2, 2, 1, 1, 2, 2, 1, 1];
// Anything beyond this is malicious
const MAX_BOX_NESTING_DEPTH = 64;
class IsobmffDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_3__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.moovSlice = null;
        this.currentTrack = null;
        this.tracks = [];
        this.idToTrack = new Map();
        this.metadataPromise = null;
        this.movieTimescale = -1;
        this.movieDurationInTimescale = -1;
        this.movieMatrix = _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .IDENTITY_MATRIX */ .Pb;
        this.isQuickTime = false;
        this.metadataTags = {};
        this.currentMetadataKeys = null;
        this.isFragmented = false;
        this.fragmentTrackDefaults = new Map();
        this.psshBoxes = [];
        this.currentFragment = null;
        this.isReadingTraf = false;
        this.currentFragmentTrackState = null;
        /**
         * Caches the last fragment that was read. Based on the assumption that there will be multiple reads to the
         * same fragment in quick succession.
         */
        this.lastReadFragment = null;
        this.fragmentSummaries = new Map(); // Keyed by moof offset
        this.decryptionKeyCache = new Map();
        this.boxNestingDepth = 0;
        this.reader = input._reader;
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.tracks.map(track => track.trackBacking);
    }
    async getMimeType() {
        await this.readMetadata();
        const backings = await this.getTrackBackings();
        const codecStrings = await Promise.all(backings.map(x => x.getDecoderConfig().then(c => c?.codec ?? null)));
        return (0,_isobmff_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .buildIsobmffMimeType */ .Xh)({
            isQuickTime: this.isQuickTime,
            hasVideo: this.tracks.some(x => x.info?.type === 'video'),
            hasAudio: this.tracks.some(x => x.info?.type === 'audio'),
            codecStrings: codecStrings.filter(Boolean),
        });
    }
    async getMetadataTags() {
        await this.readMetadata();
        return this.metadataTags;
    }
    readMetadata() {
        return this.metadataPromise ??= (async () => {
            let currentPos = 0;
            let lookForMfraBox = false;
            let foundMovieBoxes = false;
            while (true) {
                let slice = this.reader.requestSliceRange(currentPos, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_BOX_HEADER_SIZE */ .Xk);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    break;
                const startPos = currentPos;
                const boxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(slice);
                if (!boxInfo) {
                    break;
                }
                if ((boxInfo.name === 'ftyp' || boxInfo.name === 'styp') && slice.remainingLength >= 4) {
                    const majorBrand = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                    this.isQuickTime = majorBrand === 'qt  ';
                }
                else if (boxInfo.name === 'moov') {
                    // Found moov, load it
                    let moovSlice = this.reader.requestSlice(slice.filePos, boxInfo.contentSize);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(moovSlice))
                        moovSlice = await moovSlice;
                    if (!moovSlice)
                        break;
                    this.moovSlice = moovSlice;
                    this.readContiguousBoxes(this.moovSlice);
                    if (this.movieTimescale === -1) {
                        throw new Error('Invalid moov box: missing mvhd box.');
                    }
                    for (const track of this.tracks) {
                        // Modify the edit list offset based on the previous segment durations. They are in different
                        // timescales, so we first convert to seconds and then into the track timescale.
                        const previousSegmentDurationsInSeconds = track.editListPreviousSegmentDurations / this.movieTimescale;
                        track.editListOffset -= Math.round(previousSegmentDurationsInSeconds * track.timescale);
                    }
                    lookForMfraBox = this.isFragmented
                        && this.reader.fileSize !== null
                        && this.reader.fileSize > startPos + boxInfo.totalSize; // There's more after the moov box
                    foundMovieBoxes = true;
                    break;
                }
                else if (boxInfo.name === 'moof') {
                    if (!this.input._initInput) {
                        throw new Error('"moof" box encountered with no "moov" box present; this file is likely a Segment as'
                            + ' described in ISO/IEC 14496-12 Section 8.16. A separate init file that contains a "moov"'
                            + ' box is required to read this file, please provide it using InputOptions.initInput.');
                    }
                    await this.copyMetadataFromInitInput(this.input._initInput);
                    lookForMfraBox = false; // No point in doing it for segment files
                    foundMovieBoxes = true;
                    break;
                }
                currentPos = startPos + boxInfo.totalSize;
            }
            if (!foundMovieBoxes && this.input._initInput) {
                // A segment file is allowed to hold zero fragments, in which case there's no moof box to key off of.
                // It's still a perfectly valid segment, so let's take the tracks from the init input.
                await this.copyMetadataFromInitInput(this.input._initInput);
            }
            if (lookForMfraBox) {
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.reader.fileSize !== null);
                // The last 4 bytes may contain the size of the mfra box at the end of the file
                let lastWordSlice = this.reader.requestSlice(this.reader.fileSize - 4, 4);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(lastWordSlice))
                    lastWordSlice = await lastWordSlice;
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(lastWordSlice);
                const lastWord = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(lastWordSlice);
                const potentialMfraPos = this.reader.fileSize - lastWord;
                if (potentialMfraPos >= 0 && potentialMfraPos <= this.reader.fileSize - _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_BOX_HEADER_SIZE */ .Xk) {
                    let mfraHeaderSlice = this.reader.requestSliceRange(potentialMfraPos, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_BOX_HEADER_SIZE */ .Xk);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(mfraHeaderSlice))
                        mfraHeaderSlice = await mfraHeaderSlice;
                    if (mfraHeaderSlice) {
                        const boxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(mfraHeaderSlice);
                        if (boxInfo && boxInfo.name === 'mfra') {
                            // We found the mfra box, allowing for much better random access. Let's parse it.
                            let mfraSlice = this.reader.requestSlice(mfraHeaderSlice.filePos, boxInfo.contentSize);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(mfraSlice))
                                mfraSlice = await mfraSlice;
                            if (mfraSlice) {
                                this.readContiguousBoxes(mfraSlice);
                            }
                        }
                    }
                }
            }
            for (const track of this.tracks) {
                // Sort by timestamp in case it's not naturally sorted, and remove multiple entries for the same time
                const table = track.fragmentLookupTable;
                table.sort((a, b) => a.timestamp - b.timestamp);
                let writeIndex = 0;
                for (const entry of table) {
                    if (writeIndex === 0 || entry.timestamp !== table[writeIndex - 1].timestamp) {
                        table[writeIndex++] = entry;
                    }
                }
                table.length = writeIndex;
            }
        })();
    }
    async copyMetadataFromInitInput(initInput) {
        const initDemuxer = (await initInput._getDemuxer());
        if (initDemuxer.constructor !== IsobmffDemuxer) {
            throw new Error('Init input must match the input\'s format.');
        }
        await initDemuxer.readMetadata();
        this.movieTimescale = initDemuxer.movieTimescale;
        this.movieDurationInTimescale = initDemuxer.movieDurationInTimescale;
        this.movieMatrix = initDemuxer.movieMatrix;
        this.metadataTags = initDemuxer.metadataTags;
        this.isFragmented = true;
        this.fragmentTrackDefaults = initDemuxer.fragmentTrackDefaults;
        this.psshBoxes = initDemuxer.psshBoxes;
        // Create tracks from the init input's tracks
        for (const foreignTrack of initDemuxer.tracks) {
            const track = {
                id: foreignTrack.id,
                demuxer: this,
                trackBacking: null,
                disposition: foreignTrack.disposition,
                timescale: foreignTrack.timescale,
                durationInMediaTimescale: foreignTrack.durationInMediaTimescale,
                durationInMovieTimescale: foreignTrack.durationInMovieTimescale,
                matrix: foreignTrack.matrix,
                internalCodecId: foreignTrack.internalCodecId,
                name: foreignTrack.name,
                languageCode: foreignTrack.languageCode,
                sampleTableByteOffset: null,
                sampleTable: null,
                fragmentLookupTable: [],
                fragmentPositionCache: [],
                editListPreviousSegmentDurations: foreignTrack.editListPreviousSegmentDurations,
                editListOffset: foreignTrack.editListOffset,
                encryptionInfo: foreignTrack.encryptionInfo,
                encryptionAuxInfo: null,
                frmaCodecString: null,
                maxBitrate: foreignTrack.maxBitrate,
                avgBitrate: foreignTrack.avgBitrate,
                info: foreignTrack.info,
            };
            if (foreignTrack.trackBacking) {
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(track.info);
                if (track.info.type === 'video' && track.info.width !== -1) {
                    const videoTrack = track;
                    track.trackBacking = new IsobmffVideoTrackBacking(videoTrack);
                    this.tracks.push(track);
                    this.idToTrack.set(track.id, track);
                }
                else if (track.info.type === 'audio' && track.info.numberOfChannels !== -1) {
                    const audioTrack = track;
                    track.trackBacking = new IsobmffAudioTrackBacking(audioTrack);
                    this.tracks.push(track);
                    this.idToTrack.set(track.id, track);
                }
            }
            else {
                // The track didn't have enough info to warrant a backing
            }
        }
    }
    getSampleTableForTrack(internalTrack) {
        if (internalTrack.sampleTable) {
            return internalTrack.sampleTable;
        }
        const sampleTable = {
            sampleTimingEntries: [],
            sampleCompositionTimeOffsets: [],
            sampleSizes: [],
            sampleCount: 0,
            cumulativeSampleSizes: null,
            keySampleIndices: null,
            chunkOffsets: [],
            sampleToChunk: [],
            sortedCompositionTimeOffsets: null,
        };
        internalTrack.sampleTable = sampleTable;
        if (internalTrack.sampleTableByteOffset === null) {
            // There's no sample table to read, it's in another file (happens with segments)
            return sampleTable;
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.moovSlice);
        const stblContainerSlice = this.moovSlice.slice(internalTrack.sampleTableByteOffset);
        this.currentTrack = internalTrack;
        try {
            this.traverseBox(stblContainerSlice);
        }
        catch (error) {
            internalTrack.sampleTable = null;
            throw error;
        }
        finally {
            this.currentTrack = null;
        }
        const lastTimingEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(sampleTable.sampleTimingEntries);
        const lastChunkEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleToChunk, sampleTable.chunkOffsets.length - 1, x => x.startChunkIndex);
        const lastChunkEntry = sampleTable.sampleToChunk[lastChunkEntryIndex];
        // Clamp the sample count on the minimum of what all the subentries tell us
        sampleTable.sampleCount = Math.min(sampleTable.sampleCount, lastTimingEntry ? lastTimingEntry.startIndex + lastTimingEntry.count : 0, lastChunkEntry
            ? lastChunkEntry.startSampleIndex
                + (sampleTable.chunkOffsets.length - lastChunkEntry.startChunkIndex) * lastChunkEntry.samplesPerChunk
            : 0);
        capEntryCounts(sampleTable.sampleTimingEntries, sampleTable.sampleCount);
        capEntryCounts(sampleTable.sampleCompositionTimeOffsets, sampleTable.sampleCount);
        const isPcmCodec = internalTrack.info?.type === 'audio'
            && internalTrack.info.codec
            && _codec_js__WEBPACK_IMPORTED_MODULE_1__/* .PCM_AUDIO_CODECS */ .Wq.includes(internalTrack.info.codec);
        if (isPcmCodec
            && sampleTable.sampleCompositionTimeOffsets.length === 0
            && sampleTable.sampleTimingEntries.length > 0) {
            // If the audio has PCM samples, the way the samples are defined in the sample table is somewhat
            // suboptimal: Each individual audio sample is its own sample, meaning we can have 48000 samples per second.
            // Because we treat each sample as its own atomic unit that can be decoded, this would lead to a huge
            // amount of very short samples for PCM audio. So instead, we make a transformation: If the audio is in PCM,
            // we say that each chunk (that normally holds many samples) now is one big sample. We can this because
            // the samples in the chunk are contiguous and the format is PCM, so the entire chunk as one thing still
            // encodes valid audio information.
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(internalTrack.info?.type === 'audio');
            const pcmInfo = (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .parsePcmCodec */ .Ei)(internalTrack.info.codec);
            const newSampleTimingEntries = [];
            const newSampleSizes = [];
            for (let i = 0; i < sampleTable.sampleToChunk.length; i++) {
                const chunkEntry = sampleTable.sampleToChunk[i];
                const nextEntry = sampleTable.sampleToChunk[i + 1];
                const chunkCount = Math.min(nextEntry ? nextEntry.startChunkIndex : Infinity, sampleTable.chunkOffsets.length) - chunkEntry.startChunkIndex;
                const newStartSampleIndex = newSampleSizes.length;
                for (let j = 0; j < chunkCount; j++) {
                    const startSampleIndex = chunkEntry.startSampleIndex + j * chunkEntry.samplesPerChunk;
                    const endSampleIndex = startSampleIndex + chunkEntry.samplesPerChunk; // Exclusive, outside of chunk
                    const startTimingEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleTimingEntries, startSampleIndex, x => x.startIndex);
                    const startTimingEntry = sampleTable.sampleTimingEntries[startTimingEntryIndex];
                    const endTimingEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleTimingEntries, endSampleIndex, x => x.startIndex);
                    const endTimingEntry = sampleTable.sampleTimingEntries[endTimingEntryIndex];
                    const firstSampleTimestamp = startTimingEntry.startDecodeTimestamp
                        + (startSampleIndex - startTimingEntry.startIndex) * startTimingEntry.delta;
                    const lastSampleTimestamp = endTimingEntry.startDecodeTimestamp
                        + (endSampleIndex - endTimingEntry.startIndex) * endTimingEntry.delta;
                    const delta = lastSampleTimestamp - firstSampleTimestamp;
                    const lastSampleTimingEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(newSampleTimingEntries);
                    if (lastSampleTimingEntry && lastSampleTimingEntry.delta === delta) {
                        lastSampleTimingEntry.count++;
                    }
                    else {
                        // One sample for the entire chunk
                        newSampleTimingEntries.push({
                            startIndex: newSampleSizes.length,
                            startDecodeTimestamp: firstSampleTimestamp,
                            count: 1,
                            delta,
                        });
                    }
                    // Instead of determining the chunk's size by looping over the samples sizes in the sample table, we
                    // can directly compute it as we know how many PCM frames are in this chunk (from its duration, as a
                    // sample may span more than one frame), and the size of each PCM frame. This also improves
                    // compatibility with some files which fail to write proper sample size values into their sample
                    // tables in the PCM case.
                    const frameCount = Math.round(delta * internalTrack.info.sampleRate / internalTrack.timescale);
                    const chunkSize = frameCount * pcmInfo.sampleSize * internalTrack.info.numberOfChannels;
                    newSampleSizes.push(chunkSize);
                }
                // The new samples are numbered consecutively, even if the chunks don't start at the first one
                chunkEntry.startSampleIndex = newStartSampleIndex;
                chunkEntry.samplesPerChunk = 1;
            }
            sampleTable.sampleTimingEntries = newSampleTimingEntries;
            sampleTable.sampleSizes = newSampleSizes;
            sampleTable.sampleCount = newSampleSizes.length;
        }
        if (sampleTable.sampleCompositionTimeOffsets.length > 0) {
            // Presentation order differs from decode order. Let's prepare the offset entries for timestamped-keyed
            // random access later
            const entries = sampleTable.sampleCompositionTimeOffsets;
            const lastEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(entries);
            const coveredSampleCount = lastEntry.startIndex + lastEntry.count;
            if (coveredSampleCount < sampleTable.sampleCount) {
                // The remaining samples have no offset
                entries.push({
                    startIndex: coveredSampleCount,
                    count: sampleTable.sampleCount - coveredSampleCount,
                    offset: 0,
                    startTimestamp: -1,
                    lastTimestamp: -1,
                    maxLastTimestamp: -1,
                });
            }
            const sortedEntries = entries.filter(entry => entry.count > 0);
            const timingEntries = sampleTable.sampleTimingEntries;
            let timingEntryIndex = 0;
            const getDecodeTimestampAhead = (sampleIndex) => {
                while (timingEntryIndex + 1 < timingEntries.length
                    && timingEntries[timingEntryIndex + 1].startIndex <= sampleIndex) {
                    timingEntryIndex++;
                }
                const timingEntry = timingEntries[timingEntryIndex];
                return timingEntry.startDecodeTimestamp + (sampleIndex - timingEntry.startIndex) * timingEntry.delta;
            };
            for (const entry of sortedEntries) {
                const lastSampleIndex = entry.startIndex + entry.count - 1;
                entry.startTimestamp = getDecodeTimestampAhead(entry.startIndex) + entry.offset;
                entry.lastTimestamp = getDecodeTimestampAhead(lastSampleIndex) + entry.offset;
            }
            sortedEntries.sort((a, b) => a.startTimestamp - b.startTimestamp || a.startIndex - b.startIndex);
            let maxLastTimestamp = -Infinity;
            for (const entry of sortedEntries) {
                maxLastTimestamp = Math.max(maxLastTimestamp, entry.lastTimestamp);
                entry.maxLastTimestamp = maxLastTimestamp;
            }
            sampleTable.sortedCompositionTimeOffsets = sortedEntries;
        }
        else {
            // If they're not defined, we can simply use the decode timestamps as presentation timestamps
        }
        if (sampleTable.sampleSizes.length > 1) {
            sampleTable.cumulativeSampleSizes = [0];
            for (let i = 0; i < sampleTable.sampleSizes.length; i++) {
                sampleTable.cumulativeSampleSizes.push(sampleTable.cumulativeSampleSizes[i] + sampleTable.sampleSizes[i]);
            }
        }
        return sampleTable;
    }
    readFragment(startPos) {
        if (this.lastReadFragment?.moofOffset === startPos) {
            // Also covers reads still in progress, so concurrent reads of the same fragment share all the work
            return this.lastReadFragment.promise;
        }
        const promise = (async () => {
            let headerSlice = this.reader.requestSliceRange(startPos, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_BOX_HEADER_SIZE */ .Xk);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(headerSlice))
                headerSlice = await headerSlice;
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(headerSlice);
            const moofBoxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(headerSlice);
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(moofBoxInfo?.name === 'moof');
            let entireSlice = this.reader.requestSlice(startPos, moofBoxInfo.totalSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(entireSlice))
                entireSlice = await entireSlice;
            if (!entireSlice)
                return null; // The moof box is cut off
            this.traverseBox(entireSlice);
            // The moof box case leaves the parsed fragment for us to pick up
            const fragment = this.currentFragment;
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(fragment && fragment.moofOffset === startPos);
            this.currentFragment = null;
            this.fragmentSummaries.set(startPos, {
                moofSize: fragment.moofSize,
                trackIds: new Set(fragment.trackData.keys()),
            });
            for (const [, trackData] of fragment.trackData) {
                const track = trackData.track;
                const { fragmentPositionCache } = track;
                if (!trackData.startTimestampIsFinal) {
                    // It may be that some tracks don't define the base decode time, i.e. when the fragment begins. This
                    // we'll need to figure out the start timestamp another way. We'll compute the timestamp by
                    // accessing the lookup entries and fragment cache, which works out nicely with the lookup
                    // algorithm: If these exist, then the lookup will automatically start at the furthest possible
                    // point. If they don't, the lookup starts sequentially from the start, incrementally summing up all
                    // fragment durations. It's sort of implicit, but it ends up working nicely.
                    // The table is sorted by timestamp, which for any sane file means it's also sorted by offset
                    const lookupEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchExact */ .pl)(track.fragmentLookupTable, fragment.moofOffset, x => x.moofOffset);
                    const lookupEntry = track.fragmentLookupTable[lookupEntryIndex];
                    const lookupEntryIsValid = lookupEntry
                        && trackData.trunSampleCounts.length >= lookupEntry.trunNumber
                        && trackData.trunSampleCounts[lookupEntry.trunNumber - 1] >= lookupEntry.sampleNumber;
                    if (lookupEntryIsValid) {
                        // We ignore traf number here, since we've already matched based on track ID
                        let sampleIndex = 0;
                        for (let i = 1; i < lookupEntry.trunNumber; i++) {
                            sampleIndex += trackData.trunSampleCounts[i - 1];
                        }
                        sampleIndex += lookupEntry.sampleNumber - 1;
                        const sample = trackData.samples[sampleIndex];
                        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(sample); // Must hold due to the above range checks
                        // The timestamp in the lookup entry describes the timestamp of the referenced sample
                        const timestampOffset = lookupEntry.timestamp - sample.presentationTimestamp;
                        offsetFragmentTrackDataByTimestamp(trackData, timestampOffset);
                    }
                    else {
                        const lastCacheIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(fragmentPositionCache, fragment.moofOffset - 1, x => x.moofOffset);
                        if (lastCacheIndex !== -1) {
                            // Let's continue decoding where the previous fragment in the cache left off
                            const lastCache = fragmentPositionCache[lastCacheIndex];
                            offsetFragmentTrackDataByTimestamp(trackData, lastCache.endDecodeTimestamp);
                        }
                        else {
                            // We're the first fragment, so we continue where the samples in the moov box end (which is
                            // at 0 if there are none)
                            const lastTimingEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(this.getSampleTableForTrack(track).sampleTimingEntries);
                            if (lastTimingEntry) {
                                const { startDecodeTimestamp, count, delta } = lastTimingEntry;
                                offsetFragmentTrackDataByTimestamp(trackData, startDecodeTimestamp + count * delta);
                            }
                        }
                    }
                    trackData.startTimestampIsFinal = true;
                }
                // Let's remember that a fragment with a given timestamp is here, speeding up future lookups if no
                // lookup table exists
                const insertionIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(fragmentPositionCache, trackData.startTimestamp, x => x.startTimestamp);
                const previousEntry = fragmentPositionCache[insertionIndex];
                const nextEntry = fragmentPositionCache[insertionIndex + 1];
                // Only remember it if the timestamp order matches the moof offset order
                if ((!previousEntry || previousEntry.moofOffset < fragment.moofOffset)
                    && (!nextEntry || nextEntry.moofOffset > fragment.moofOffset)) {
                    fragmentPositionCache.splice(insertionIndex + 1, 0, {
                        moofOffset: fragment.moofOffset,
                        startTimestamp: trackData.startTimestamp,
                        endDecodeTimestamp: trackData.endDecodeTimestamp,
                        hasKeyFrame: trackData.firstKeyFrameTimestamp !== null,
                    });
                }
                // If senc wasn't parsed but saiz+saio were, fetch the aux info now and stamp each sample with it
                if (trackData.encryptionAuxInfo && track.encryptionInfo) {
                    const entries = await resolveEncryptionAuxInfo(this.reader, track.encryptionInfo, trackData.encryptionAuxInfo);
                    for (let i = 0; i < Math.min(trackData.samples.length, entries.length); i++) {
                        const entry = entries[i];
                        trackData.samples[i].encryption = entry;
                    }
                }
            }
            return fragment;
        })();
        this.lastReadFragment = {
            moofOffset: startPos,
            promise,
        };
        // A failed read shouldn't stick around
        promise.catch(() => {
            if (this.lastReadFragment?.promise === promise) {
                this.lastReadFragment = null;
            }
        });
        return promise;
    }
    readContiguousBoxes(slice) {
        if (this.boxNestingDepth === MAX_BOX_NESTING_DEPTH) {
            throw new Error('Invalid file: boxes are nested too deeply.');
        }
        const startIndex = slice.filePos;
        this.boxNestingDepth++;
        try {
            while (slice.filePos - startIndex <= slice.length - _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM) {
                const foundBox = this.traverseBox(slice);
                if (!foundBox) {
                    break;
                }
            }
        }
        finally {
            this.boxNestingDepth--;
        }
    }
    // eslint-disable-next-line @stylistic/generator-star-spacing
    *iterateContiguousBoxes(slice) {
        const startIndex = slice.filePos;
        while (slice.filePos - startIndex <= slice.length - _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM) {
            const startPos = slice.filePos;
            const boxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(slice);
            if (!boxInfo) {
                break;
            }
            yield { boxInfo, slice };
            slice.filePos = startPos + boxInfo.totalSize;
        }
    }
    traverseBox(slice) {
        const startPos = slice.filePos;
        const boxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(slice);
        if (!boxInfo) {
            return false;
        }
        const contentStartPos = slice.filePos;
        const boxEndPos = startPos + boxInfo.totalSize;
        switch (boxInfo.name) {
            case 'mdia':
            case 'minf':
            case 'dinf':
            case 'mfra':
            case 'edts':
            case 'sinf':
            case 'schi':
                {
                    this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                }
                ;
                break;
            case 'mvhd':
                {
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    let creationTime;
                    if (version === 1) {
                        creationTime = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                        slice.skip(8); // Modification time
                        this.movieTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        this.movieDurationInTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                    }
                    else {
                        creationTime = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        slice.skip(4); // Modification time
                        this.movieTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        this.movieDurationInTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    if (creationTime !== 0) {
                        this.metadataTags.creationTime = new Date(1000 * (creationTime - _isobmff_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .TIMESTAMP_OFFSET */ .dp));
                    }
                    else {
                        // Assume this means the creation time isn't set (I doubt the file was created in 1904)
                    }
                    if (this.movieTimescale === 0) {
                        throw new Error('Invalid mvhd box: timescale must not be 0.');
                    }
                    slice.skip(4 + 2 + 2 + 2 * 4); // Rate, volume, reserved
                    this.movieMatrix = readMatrix(slice);
                }
                ;
                break;
            case 'trak':
                {
                    if (this.currentFragment || this.currentTrack) {
                        break; // Misplaced
                    }
                    const track = {
                        id: -1,
                        demuxer: this,
                        trackBacking: null,
                        disposition: {
                            ..._metadata_js__WEBPACK_IMPORTED_MODULE_9__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
                            primary: false,
                        },
                        info: null,
                        timescale: -1,
                        durationInMovieTimescale: -1,
                        durationInMediaTimescale: -1,
                        matrix: _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .IDENTITY_MATRIX */ .Pb,
                        internalCodecId: null,
                        name: null,
                        languageCode: _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .UNDETERMINED_LANGUAGE */ .IR,
                        sampleTableByteOffset: -1,
                        sampleTable: null,
                        fragmentLookupTable: [],
                        fragmentPositionCache: [],
                        editListPreviousSegmentDurations: 0,
                        editListOffset: 0,
                        encryptionInfo: null,
                        encryptionAuxInfo: null,
                        frmaCodecString: null,
                        maxBitrate: null,
                        avgBitrate: null,
                    };
                    this.currentTrack = track;
                    this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    if (track.id !== -1
                        && track.timescale !== -1
                        && track.info !== null
                        && track.sampleTableByteOffset !== -1) {
                        if (track.info.type === 'video' && track.info.width !== -1) {
                            const videoTrack = track;
                            track.trackBacking = new IsobmffVideoTrackBacking(videoTrack);
                            this.tracks.push(track);
                            this.idToTrack.set(track.id, track);
                        }
                        else if (track.info.type === 'audio' && track.info.numberOfChannels !== -1) {
                            const audioTrack = track;
                            track.trackBacking = new IsobmffAudioTrackBacking(audioTrack);
                            this.tracks.push(track);
                            this.idToTrack.set(track.id, track);
                        }
                    }
                    this.currentTrack = null;
                }
                ;
                break;
            case 'tkhd':
                {
                    const track = this.currentTrack;
                    if (!track || this.currentFragment) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    // Spec says disabled tracks are to be treated like they don't exist, but in practice, they are treated
                    // more like non-default tracks.
                    const trackEnabled = !!(flags & 0x1);
                    track.disposition.default = trackEnabled;
                    // Skip over creation & modification time to reach the track ID
                    if (version === 0) {
                        slice.skip(8);
                        track.id = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        slice.skip(4);
                        track.durationInMovieTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    else if (version === 1) {
                        slice.skip(16);
                        track.id = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        slice.skip(4);
                        track.durationInMovieTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                    }
                    else {
                        throw new Error(`Incorrect track header version ${version}.`);
                    }
                    slice.skip(2 * 4 + 2 + 2 + 2 + 2);
                    const trackMatrix = readMatrix(slice);
                    // The track matrix maps into movie space, and the movie matrix then maps into the final output space
                    track.matrix = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .multiplyMatrices */ .ZG)(trackMatrix, this.movieMatrix);
                }
                ;
                break;
            case 'elst':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    let relevantEntryFound = false;
                    let previousSegmentDurations = 0;
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entryCount; i++) {
                        const segmentDuration = version === 1
                            ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice)
                            : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const mediaTime = version === 1
                            ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI64Be */ .B5)(slice)
                            : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI32Be */ .Ar)(slice);
                        const mediaRate = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice);
                        if (relevantEntryFound) {
                            _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Unsupported edit list: multiple edits are not currently supported. Only using first edit.');
                            break;
                        }
                        if (mediaTime === -1) {
                            previousSegmentDurations += segmentDuration;
                            continue;
                        }
                        if (mediaRate !== 1) {
                            _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Unsupported edit list entry: media rate must be 1.');
                            break;
                        }
                        track.editListPreviousSegmentDurations = previousSegmentDurations;
                        track.editListOffset = mediaTime;
                        relevantEntryFound = true;
                    }
                }
                ;
                break;
            case 'mdhd':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    if (version === 0) {
                        slice.skip(8);
                        track.timescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        track.durationInMediaTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    else if (version === 1) {
                        slice.skip(16);
                        track.timescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        track.durationInMediaTimescale = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                    }
                    if (track.durationInMediaTimescale === 2 ** (version === 1 ? 64 : 32) - 1) {
                        // All ones means the duration is unknown
                        track.durationInMediaTimescale = -1;
                    }
                    if (track.timescale === 0) {
                        throw new Error('Invalid mdhd box: timescale must not be 0.');
                    }
                    let language = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                    if (language > 0) {
                        track.languageCode = '';
                        for (let i = 0; i < 3; i++) {
                            track.languageCode = String.fromCharCode(0x60 + (language & 0b11111)) + track.languageCode;
                            language >>= 5;
                        }
                        if (!(0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isIso639Dash2LanguageCode */ .Nu)(track.languageCode)) {
                            // Sometimes the bytes are garbage
                            track.languageCode = _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .UNDETERMINED_LANGUAGE */ .IR;
                        }
                    }
                }
                ;
                break;
            case 'hdlr':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    slice.skip(8); // Version + flags + pre-defined
                    const handlerType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                    if (handlerType === 'vide') {
                        track.info = {
                            type: 'video',
                            width: -1,
                            height: -1,
                            squarePixelWidth: -1,
                            squarePixelHeight: -1,
                            codec: null,
                            codecDescription: null,
                            colorSpace: { ..._misc_js__WEBPACK_IMPORTED_MODULE_4__/* .EMPTY_COLOR_SPACE */ .jW },
                            avcType: null,
                            avcCodecInfo: null,
                            hevcType: null,
                            hevcCodecInfo: null,
                            vp9CodecInfo: null,
                            av1CodecInfo: null,
                            proresCodecInfo: null,
                            proresFormat: null,
                        };
                    }
                    else if (handlerType === 'soun') {
                        track.info = {
                            type: 'audio',
                            numberOfChannels: -1,
                            sampleRate: -1,
                            codec: null,
                            codecDescription: null,
                            aacCodecInfo: null,
                            dtsFormat: null,
                            pcmLittleEndian: false,
                            pcmSampleSize: null,
                        };
                    }
                }
                ;
                break;
            case 'stbl':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    track.sampleTableByteOffset = startPos;
                    this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                }
                ;
                break;
            case 'stsd':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (track.info === null || track.sampleTable) {
                        break;
                    }
                    const stsdVersion = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    const entries = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entries; i++) {
                        const sampleBoxStartPos = slice.filePos;
                        const sampleBoxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(slice);
                        if (!sampleBoxInfo) {
                            break;
                        }
                        track.internalCodecId = sampleBoxInfo.name;
                        const lowercaseBoxName = sampleBoxInfo.name.toLowerCase();
                        if (track.info.type === 'video') {
                            slice.skip(6 * 1 + 2 + 2 + 2 + 3 * 4);
                            track.info.width = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            track.info.height = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            track.info.squarePixelWidth = track.info.width;
                            track.info.squarePixelHeight = track.info.height;
                            slice.skip(4 + 4 + 4 + 2 + 32 + 2 + 2);
                            track.frmaCodecString = null;
                            this.readContiguousBoxes(slice.slice(slice.filePos, (sampleBoxStartPos + sampleBoxInfo.totalSize) - slice.filePos));
                            const codecName = lowercaseBoxName === 'encv'
                                ? track.frmaCodecString
                                : lowercaseBoxName;
                            track.frmaCodecString = null;
                            if (codecName === 'avc1' || codecName === 'avc3') {
                                track.info.codec = 'avc';
                                track.info.avcType = codecName === 'avc1' ? 1 : 3;
                            }
                            else if (codecName === 'hvc1' || codecName === 'hev1') {
                                track.info.codec = 'hevc';
                                track.info.hevcType = codecName;
                            }
                            else if (codecName === 'vp08') {
                                track.info.codec = 'vp8';
                            }
                            else if (codecName === 'vp09') {
                                track.info.codec = 'vp9';
                            }
                            else if (codecName === 'av01') {
                                track.info.codec = 'av1';
                            }
                            else if (_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .PRORES_FOURCCS */ .Y2.includes(lowercaseBoxName)) {
                                track.info.codec = 'prores';
                                track.info.proresFormat = lowercaseBoxName;
                            }
                            else if (codecName === null) {
                                _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unknown encrypted video codec due to missing frma box.`);
                            }
                            else {
                                _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported video codec (sample entry type '${sampleBoxInfo.name}').`);
                            }
                        }
                        else {
                            slice.skip(6 * 1 + 2);
                            const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            slice.skip(3 * 2);
                            let channelCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            let sampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            slice.skip(2 * 2);
                            // Can't use fixed16_16 as that's signed
                            let sampleRate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice) / 0x10000;
                            let lpcmFlags = null;
                            if (stsdVersion === 0 && version > 0) {
                                // Additional QuickTime fields
                                if (version === 1) {
                                    slice.skip(4);
                                    sampleSize = 8 * (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                                    slice.skip(2 * 4);
                                }
                                else if (version === 2) {
                                    slice.skip(4);
                                    sampleRate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readF64Be */ ._3)(slice);
                                    channelCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                                    slice.skip(4); // Always 0x7f000000
                                    sampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                                    lpcmFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                                    slice.skip(2 * 4);
                                }
                            }
                            track.info.numberOfChannels = channelCount;
                            // A sample rate that doesn't fit is written as 0, making the media timescale our best guess
                            track.info.sampleRate = sampleRate || track.timescale;
                            track.frmaCodecString = null;
                            this.readContiguousBoxes(slice.slice(slice.filePos, (sampleBoxStartPos + sampleBoxInfo.totalSize) - slice.filePos));
                            const codecName = lowercaseBoxName === 'enca'
                                ? track.frmaCodecString
                                : lowercaseBoxName;
                            track.frmaCodecString = null;
                            // developer.apple.com/documentation/quicktime-file-format/sound_sample_descriptions/
                            if (codecName === 'mp4a') {
                                // The codec is set by the esds box
                            }
                            else if (codecName === '.mp3') {
                                track.info.codec = 'mp3';
                            }
                            else if (codecName === 'opus') {
                                track.info.codec = 'opus';
                                track.info.sampleRate = _codec_js__WEBPACK_IMPORTED_MODULE_1__/* .OPUS_SAMPLE_RATE */ .yo; // Always the same
                            }
                            else if (codecName === 'flac') {
                                track.info.codec = 'flac';
                            }
                            else if (codecName === 'ulaw') {
                                track.info.codec = 'ulaw';
                            }
                            else if (codecName === 'alaw') {
                                track.info.codec = 'alaw';
                            }
                            else if (codecName === 'ac-3') {
                                track.info.codec = 'ac3';
                            }
                            else if (codecName === 'ec-3') {
                                track.info.codec = 'eac3';
                            }
                            else if (_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .DTS_FOURCCS */ .Sf.includes(codecName)) {
                                track.info.codec = 'dts';
                                track.info.dtsFormat = codecName;
                            }
                            else if (codecName === 'mlpa') {
                                track.info.codec = 'truehd';
                            }
                            else if (codecName === 'twos') {
                                if (sampleSize === 8) {
                                    track.info.codec = 'pcm-s8';
                                }
                                else if (sampleSize === 16) {
                                    track.info.codec = track.info.pcmLittleEndian ? 'pcm-s16' : 'pcm-s16be';
                                }
                                else {
                                    _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported sample size ${sampleSize} for codec 'twos'.`);
                                    track.info.codec = null;
                                }
                            }
                            else if (codecName === 'sowt') {
                                if (sampleSize === 8) {
                                    track.info.codec = 'pcm-s8';
                                }
                                else if (sampleSize === 16) {
                                    track.info.codec = 'pcm-s16';
                                }
                                else {
                                    _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported sample size ${sampleSize} for codec 'sowt'.`);
                                    track.info.codec = null;
                                }
                            }
                            else if (codecName === 'raw ') {
                                track.info.codec = 'pcm-u8';
                            }
                            else if (codecName === 'in24') {
                                track.info.codec = track.info.pcmLittleEndian ? 'pcm-s24' : 'pcm-s24be';
                            }
                            else if (codecName === 'in32') {
                                track.info.codec = track.info.pcmLittleEndian ? 'pcm-s32' : 'pcm-s32be';
                            }
                            else if (codecName === 'fl32') {
                                track.info.codec = track.info.pcmLittleEndian ? 'pcm-f32' : 'pcm-f32be';
                            }
                            else if (codecName === 'fl64') {
                                track.info.codec = track.info.pcmLittleEndian ? 'pcm-f64' : 'pcm-f64be';
                            }
                            else if (codecName === 'ipcm') {
                                const pcmSampleSize = track.info.pcmSampleSize;
                                if (track.info.pcmLittleEndian) {
                                    if (pcmSampleSize === 16) {
                                        track.info.codec = 'pcm-s16';
                                    }
                                    else if (pcmSampleSize === 24) {
                                        track.info.codec = 'pcm-s24';
                                    }
                                    else if (pcmSampleSize === 32) {
                                        track.info.codec = 'pcm-s32';
                                    }
                                    else {
                                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Invalid ipcm sample size ${pcmSampleSize}.`);
                                        track.info.codec = null;
                                    }
                                }
                                else {
                                    if (pcmSampleSize === 16) {
                                        track.info.codec = 'pcm-s16be';
                                    }
                                    else if (pcmSampleSize === 24) {
                                        track.info.codec = 'pcm-s24be';
                                    }
                                    else if (pcmSampleSize === 32) {
                                        track.info.codec = 'pcm-s32be';
                                    }
                                    else {
                                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Invalid ipcm sample size ${pcmSampleSize}.`);
                                        track.info.codec = null;
                                    }
                                }
                            }
                            else if (codecName === 'fpcm') {
                                const pcmSampleSize = track.info.pcmSampleSize;
                                if (track.info.pcmLittleEndian) {
                                    if (pcmSampleSize === 32) {
                                        track.info.codec = 'pcm-f32';
                                    }
                                    else if (pcmSampleSize === 64) {
                                        track.info.codec = 'pcm-f64';
                                    }
                                    else {
                                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Invalid fpcm sample size ${pcmSampleSize}.`);
                                        track.info.codec = null;
                                    }
                                }
                                else {
                                    if (pcmSampleSize === 32) {
                                        track.info.codec = 'pcm-f32be';
                                    }
                                    else if (pcmSampleSize === 64) {
                                        track.info.codec = 'pcm-f64be';
                                    }
                                    else {
                                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Invalid fpcm sample size ${pcmSampleSize}.`);
                                        track.info.codec = null;
                                    }
                                }
                            }
                            else if (codecName === 'lpcm' && lpcmFlags !== null) {
                                const bytesPerSample = (sampleSize + 7) >> 3;
                                const isFloat = Boolean(lpcmFlags & 1);
                                const isBigEndian = Boolean(lpcmFlags & 2);
                                const sFlags = lpcmFlags & 4 ? -1 : 0; // I guess it means "signed flags" or something?
                                if (sampleSize > 0 && sampleSize <= 64) {
                                    if (isFloat) {
                                        if (sampleSize === 32) {
                                            track.info.codec = isBigEndian ? 'pcm-f32be' : 'pcm-f32';
                                        }
                                        else if (sampleSize === 64) {
                                            track.info.codec = isBigEndian ? 'pcm-f64be' : 'pcm-f64';
                                        }
                                    }
                                    else {
                                        if (sFlags & (1 << (bytesPerSample - 1))) {
                                            if (bytesPerSample === 1) {
                                                track.info.codec = 'pcm-s8';
                                            }
                                            else if (bytesPerSample === 2) {
                                                track.info.codec = isBigEndian ? 'pcm-s16be' : 'pcm-s16';
                                            }
                                            else if (bytesPerSample === 3) {
                                                track.info.codec = isBigEndian ? 'pcm-s24be' : 'pcm-s24';
                                            }
                                            else if (bytesPerSample === 4) {
                                                track.info.codec = isBigEndian ? 'pcm-s32be' : 'pcm-s32';
                                            }
                                        }
                                        else {
                                            if (bytesPerSample === 1) {
                                                track.info.codec = 'pcm-u8';
                                            }
                                        }
                                    }
                                }
                                if (track.info.codec === null) {
                                    _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Unsupported PCM format.');
                                }
                            }
                            else if (codecName === null) {
                                _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unknown encrypted audio codec due to missing frma box.`);
                            }
                            else {
                                _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported audio codec (sample entry type '${sampleBoxInfo.name}').`);
                            }
                        }
                        slice.filePos = sampleBoxStartPos + sampleBoxInfo.totalSize;
                    }
                }
                ;
                break;
            case 'frma':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    const format = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                    const lowercase = format.toLowerCase();
                    // Tells us what codec the encrypted track actually uses
                    track.frmaCodecString = lowercase;
                }
                ;
                break;
            case 'schm':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const schemeType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                    if (schemeType === 'cenc' || schemeType === 'cens' || schemeType === 'cbcs') {
                        track.encryptionInfo = {
                            scheme: schemeType,
                            defaultKid: null,
                            defaultIsProtected: null,
                            defaultPerSampleIvSize: null,
                            defaultConstantIv: null,
                            defaultCryptByteBlock: null,
                            defaultSkipByteBlock: null,
                        };
                    }
                    else {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported encryption scheme '${schemeType}'.`);
                    }
                }
                ;
                break;
            case 'tenc':
                {
                    const track = this.currentTrack;
                    if (!track || !track.encryptionInfo) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    slice.skip(1); // Reserved
                    const patternByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    if (version > 0) {
                        track.encryptionInfo.defaultCryptByteBlock = patternByte >> 4;
                        track.encryptionInfo.defaultSkipByteBlock = patternByte & 0xf;
                    }
                    else {
                        track.encryptionInfo.defaultCryptByteBlock = 0;
                        track.encryptionInfo.defaultSkipByteBlock = 0;
                    }
                    track.encryptionInfo.defaultIsProtected = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice) !== 0;
                    track.encryptionInfo.defaultPerSampleIvSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    track.encryptionInfo.defaultKid = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .bytesToHexString */ .Br)((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, 16));
                    if (track.encryptionInfo.defaultPerSampleIvSize > 16) {
                        throw new Error('Invalid tenc box: IV size must not exceed 16 bytes.');
                    }
                    if (track.encryptionInfo.defaultIsProtected && track.encryptionInfo.defaultPerSampleIvSize === 0) {
                        const constantIvSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                        if (constantIvSize > 16) {
                            throw new Error('Invalid tenc box: IV size must not exceed 16 bytes.');
                        }
                        const constantIv = new Uint8Array(16);
                        constantIv.set((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, constantIvSize), 0);
                        track.encryptionInfo.defaultConstantIv = constantIv;
                    }
                }
                ;
                break;
            case 'avcC':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    if (boxInfo.contentSize === 0) {
                        // avcC box is empty, let's treat this like an Annex B stream
                        break;
                    }
                    track.info.codecDescription = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize);
                    const sps = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .deserializeAvcDecoderConfigurationRecord */ .BP)(track.info.codecDescription)
                        ?.sequenceParameterSets[0];
                    const spsInfo = sps && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .parseAvcSps */ .eM)(sps);
                    if (spsInfo) {
                        applySpsPixelAspectRatio(track, spsInfo.pixelAspectRatio);
                    }
                }
                ;
                break;
            case 'hvcC':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    if (boxInfo.contentSize === 0) {
                        // hvcC box is empty, let's treat this like an Annex B stream
                        break;
                    }
                    track.info.codecDescription = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize);
                    const sps = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .deserializeHevcDecoderConfigurationRecord */ .hf)(track.info.codecDescription)
                        ?.arrays.find(x => x.nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .HevcNalUnitType */ .iJ.SPS_NUT)?.nalUnits[0];
                    const spsInfo = sps && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .parseHevcSps */ .gT)(sps);
                    if (spsInfo) {
                        applySpsPixelAspectRatio(track, spsInfo.pixelAspectRatio);
                    }
                }
                ;
                break;
            case 'vpcC':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const profile = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const level = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const thirdByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const bitDepth = thirdByte >> 4;
                    const chromaSubsampling = (thirdByte >> 1) & 0b111;
                    const videoFullRangeFlag = thirdByte & 1;
                    const colourPrimaries = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const transferCharacteristics = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const matrixCoefficients = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    track.info.vp9CodecInfo = {
                        profile,
                        level,
                        bitDepth,
                        chromaSubsampling,
                        videoFullRangeFlag,
                        colourPrimaries,
                        transferCharacteristics,
                        matrixCoefficients,
                    };
                }
                ;
                break;
            case 'av1C':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    slice.skip(1); // Marker + version
                    const secondByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const profile = secondByte >> 5;
                    const level = secondByte & 0b11111;
                    const thirdByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const tier = thirdByte >> 7;
                    const highBitDepth = (thirdByte >> 6) & 1;
                    const twelveBit = (thirdByte >> 5) & 1;
                    const monochrome = (thirdByte >> 4) & 1;
                    const chromaSubsamplingX = (thirdByte >> 3) & 1;
                    const chromaSubsamplingY = (thirdByte >> 2) & 1;
                    const chromaSamplePosition = thirdByte & 0b11;
                    // Logic from https://aomediacodec.github.io/av1-spec/av1-spec.pdf
                    const bitDepth = profile === 2 && highBitDepth ? (twelveBit ? 12 : 10) : (highBitDepth ? 10 : 8);
                    slice.skip(1); // Reserved bits + initial presentation delay
                    // Parse config OBUs if there are any
                    const configObus = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize - 4);
                    const configObuInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractAv1CodecInfoFromPacket */ .UU)(configObus);
                    track.info.av1CodecInfo = {
                        profile,
                        level,
                        tier,
                        bitDepth,
                        monochrome,
                        chromaSubsamplingX,
                        chromaSubsamplingY,
                        chromaSamplePosition,
                        videoFullRangeFlag: configObuInfo?.videoFullRangeFlag ?? 0,
                        colourPrimaries: configObuInfo?.colourPrimaries ?? 2,
                        transferCharacteristics: configObuInfo?.transferCharacteristics ?? 2,
                        matrixCoefficients: configObuInfo?.matrixCoefficients ?? 2,
                    };
                }
                ;
                break;
            case 'colr':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    const colourType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                    if (colourType !== 'nclx' && colourType !== 'nclc') {
                        break;
                    }
                    const colourPrimaries = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                    const transferCharacteristics = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                    const matrixCoefficients = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                    let fullRange = undefined;
                    if (colourType === 'nclx') {
                        fullRange = Boolean((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice) & 0x80);
                    }
                    track.info.colorSpace = {
                        primaries: _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .COLOR_PRIMARIES_MAP_INVERSE */ .BL[colourPrimaries],
                        transfer: _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .TRANSFER_CHARACTERISTICS_MAP_INVERSE */ .x_[transferCharacteristics],
                        matrix: _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .MATRIX_COEFFICIENTS_MAP_INVERSE */ .fl[matrixCoefficients],
                        fullRange,
                    };
                }
                ;
                break;
            case 'pasp':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'video') {
                        break;
                    }
                    const num = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const den = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    // https://github.com/Vanilagy/mediabunny/issues/362
                    if (num > 0 && den > 0) {
                        // The ratio may already be set by the SPS, but the pasp box wins
                        track.info.squarePixelWidth = track.info.width;
                        track.info.squarePixelHeight = track.info.height;
                        if (num > den) {
                            track.info.squarePixelWidth = Math.round(track.info.width * num / den);
                        }
                        else {
                            track.info.squarePixelHeight = Math.round(track.info.height * den / num);
                        }
                    }
                }
                ;
                break;
            case 'btrt':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    slice.skip(4); // Buffer size
                    const maxBitrate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const avgBitrate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    track.maxBitrate = maxBitrate > 0 ? maxBitrate : null;
                    track.avgBitrate = avgBitrate > 0 ? avgBitrate : null;
                }
                ;
                break;
            case 'wave':
                {
                    this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                }
                ;
                break;
            case 'esds':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const { objectTypeIndication, decoderSpecificInfo } = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readEsDescriptor */ .m)(slice);
                    if (objectTypeIndication === 0x40 || objectTypeIndication === 0x67) {
                        track.info.codec = 'aac';
                        track.info.aacCodecInfo = {
                            isMpeg2: objectTypeIndication === 0x67,
                            objectType: null,
                        };
                    }
                    else if (objectTypeIndication === 0x69 || objectTypeIndication === 0x6b) {
                        track.info.codec = 'mp3';
                    }
                    else if (objectTypeIndication === 0xdd) {
                        track.info.codec = 'vorbis'; // "nonstandard, gpac uses it" - FFmpeg
                    }
                    else if (objectTypeIndication === 0xa9) {
                        track.info.codec = 'dts';
                    }
                    else {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Unsupported audio codec (objectTypeIndication ${objectTypeIndication}) - discarding track.`);
                    }
                    if (decoderSpecificInfo) {
                        track.info.codecDescription = decoderSpecificInfo;
                        if (track.info.codec === 'aac') {
                            // Let's try to deduce more accurate values directly from the AudioSpecificConfig:
                            const audioSpecificConfig = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .parseAacAudioSpecificConfig */ .zF)(track.info.codecDescription);
                            if (audioSpecificConfig.outputNumberOfChannels !== null) {
                                track.info.numberOfChannels = audioSpecificConfig.outputNumberOfChannels;
                            }
                            if (audioSpecificConfig.outputSampleRate !== null) {
                                track.info.sampleRate = audioSpecificConfig.outputSampleRate;
                            }
                        }
                    }
                }
                ;
                break;
            case 'enda':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    track.info.pcmLittleEndian = !!((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice) & 0xff); // 0xff is from FFmpeg
                }
                ;
                break;
            case 'pcmC':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    slice.skip(1 + 3); // Version + flags
                    // ISO/IEC 23003-5
                    const formatFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    track.info.pcmLittleEndian = Boolean(formatFlags & 0x01);
                    track.info.pcmSampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                }
                ;
                break;
            case 'srat':
                {
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    track.info.sampleRate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                }
                ;
                break;
            case 'dOps':
                { // Used for Opus audio
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    slice.skip(1); // Version
                    // https://www.opus-codec.org/docs/opus_in_isobmff.html
                    const outputChannelCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const preSkip = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                    const inputSampleRate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const outputGain = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI16Be */ .iH)(slice);
                    const channelMappingFamily = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    // Taking all of the rest also keeps the demixing matrix of family 3, which replaces the channel mapping
                    const channelMappingTable = channelMappingFamily !== 0
                        ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize - 11)
                        : new Uint8Array(0);
                    // https://datatracker.ietf.org/doc/html/draft-ietf-codec-oggopus-06
                    const description = new Uint8Array(8 + 1 + 1 + 2 + 4 + 2 + 1 + channelMappingTable.byteLength);
                    const view = new DataView(description.buffer);
                    view.setUint32(0, 0x4f707573, false); // 'Opus'
                    view.setUint32(4, 0x48656164, false); // 'Head'
                    view.setUint8(8, 1); // Version
                    view.setUint8(9, outputChannelCount);
                    view.setUint16(10, preSkip, true);
                    view.setUint32(12, inputSampleRate, true);
                    view.setInt16(16, outputGain, true);
                    view.setUint8(18, channelMappingFamily);
                    description.set(channelMappingTable, 19);
                    track.info.codecDescription = description;
                    track.info.numberOfChannels = outputChannelCount;
                    // Don't copy the input sample rate, irrelevant, and output sample rate is fixed
                }
                ;
                break;
            case 'dfLa':
                { // Used for FLAC audio
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    // https://datatracker.ietf.org/doc/rfc9639/
                    const BLOCK_TYPE_MASK = 0x7f;
                    const LAST_METADATA_BLOCK_FLAG_MASK = 0x80;
                    const startPos = slice.filePos;
                    while (slice.filePos < boxEndPos) {
                        const flagAndType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                        const metadataBlockLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                        const type = flagAndType & BLOCK_TYPE_MASK;
                        // It's a STREAMINFO block; let's extract the actual sample rate and channel count
                        if (type === _codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .FlacBlockType */ .A3.STREAMINFO) {
                            slice.skip(10);
                            // Extract sample rate and channel count
                            const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                            const sampleRate = word >>> 12;
                            const numberOfChannels = ((word >> 9) & 0b111) + 1;
                            track.info.sampleRate = sampleRate;
                            track.info.numberOfChannels = numberOfChannels;
                            slice.skip(20);
                        }
                        else {
                            // Simply skip ahead to the next block
                            slice.skip(metadataBlockLength);
                        }
                        if (flagAndType & LAST_METADATA_BLOCK_FLAG_MASK) {
                            break;
                        }
                    }
                    const endPos = slice.filePos;
                    slice.filePos = startPos;
                    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, endPos - startPos);
                    const description = new Uint8Array(4 + bytes.byteLength);
                    const view = new DataView(description.buffer);
                    view.setUint32(0, 0x664c6143, false); // 'fLaC'
                    description.set(bytes, 4);
                    // Set the codec description to be 'fLaC' + all metadata blocks
                    track.info.codecDescription = description;
                }
                ;
                break;
            case 'dac3':
                { // AC3SpecificBox
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, 3);
                    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_11__/* .Bitstream */ ._(bytes);
                    const fscod = bitstream.readBits(2);
                    bitstream.skipBits(5 + 3); // Skip bsid and bsmod
                    const acmod = bitstream.readBits(3);
                    const lfeon = bitstream.readBits(1);
                    if (fscod < 3) {
                        track.info.sampleRate = _shared_ac3_misc_js__WEBPACK_IMPORTED_MODULE_10__/* .AC3_SAMPLE_RATES */ .N[fscod];
                    }
                    track.info.numberOfChannels = _codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .AC3_ACMOD_CHANNEL_COUNTS */ .ux[acmod] + lfeon;
                }
                ;
                break;
            case 'dec3':
                { // EC3SpecificBox
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize);
                    const config = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .parseEac3Config */ .Sd)(bytes);
                    if (!config) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Invalid dec3 box contents, ignoring.');
                        break;
                    }
                    const sampleRate = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .getEac3SampleRate */ .PK)(config);
                    if (sampleRate !== null) {
                        track.info.sampleRate = sampleRate;
                    }
                    track.info.numberOfChannels = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .getEac3ChannelCount */ .zV)(config);
                }
                ;
                break;
            case 'ddts':
                { // DTSSpecificBox
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, Math.min(boxInfo.contentSize, _codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .DTS_SPECIFIC_BOX_SIZE */ .Xc));
                    const config = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .parseDtsSpecificBox */ .ix)(bytes);
                    if (!config) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Invalid ddts box contents, ignoring.');
                        break;
                    }
                    track.info.sampleRate = config.sampleRate;
                    if (config.numberOfChannels !== null) {
                        track.info.numberOfChannels = config.numberOfChannels;
                    }
                }
                ;
                break;
            case 'dmlp':
                { // MLPSpecificBox
                    const track = this.currentTrack;
                    if (!track || track.info?.type !== 'audio') {
                        break;
                    }
                    const formatInfo = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const rateBits = formatInfo >>> 28;
                    if (rateBits === 0xf) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Invalid dmlp box contents, ignoring.');
                        break;
                    }
                    track.info.sampleRate = (rateBits & 0x8 ? 44100 : 48000) << (rateBits & 0x7);
                    // Prefer the 8-channel presentation's assignment, falling back to the 6-channel one
                    const sixChannelAssignment = (formatInfo >>> 15) & 0x1f;
                    const eightChannelAssignment = formatInfo & 0x1fff;
                    const channelAssignment = eightChannelAssignment || sixChannelAssignment;
                    let numberOfChannels = 0;
                    for (let i = 0; i < TRUEHD_CHANNEL_ASSIGNMENT_COUNTS.length; i++) {
                        if (channelAssignment & (1 << i)) {
                            numberOfChannels += TRUEHD_CHANNEL_ASSIGNMENT_COUNTS[i];
                        }
                    }
                    track.info.numberOfChannels = numberOfChannels;
                }
                ;
                break;
            case 'stts':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    let currentIndex = 0;
                    let currentTimestamp = 0;
                    for (let i = 0; i < entryCount; i++) {
                        const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const sampleDelta = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        track.sampleTable.sampleTimingEntries.push({
                            startIndex: currentIndex,
                            startDecodeTimestamp: currentTimestamp,
                            count: sampleCount,
                            delta: sampleDelta,
                        });
                        currentIndex += sampleCount;
                        currentTimestamp += sampleCount * sampleDelta;
                    }
                }
                ;
                break;
            case 'ctts':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(1 + 3); // Version + flags
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    let sampleIndex = 0;
                    for (let i = 0; i < entryCount; i++) {
                        const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const sampleOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI32Be */ .Ar)(slice);
                        track.sampleTable.sampleCompositionTimeOffsets.push({
                            startIndex: sampleIndex,
                            count: sampleCount,
                            offset: sampleOffset,
                            startTimestamp: -1,
                            lastTimestamp: -1,
                            maxLastTimestamp: -1,
                        });
                        sampleIndex += sampleCount;
                    }
                }
                ;
                break;
            case 'stsz':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const sampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    if (sampleSize === 0) {
                        for (let i = 0; i < sampleCount; i++) {
                            const sampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                            track.sampleTable.sampleSizes.push(sampleSize);
                        }
                    }
                    else {
                        track.sampleTable.sampleSizes.push(sampleSize);
                    }
                    track.sampleTable.sampleCount = sampleCount;
                }
                ;
                break;
            case 'stz2':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    slice.skip(3); // Reserved
                    const fieldSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice); // in bits
                    const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    if (fieldSize !== 4 && fieldSize !== 8 && fieldSize !== 16) {
                        throw new Error(`Invalid stz2 box: unsupported field size ${fieldSize}.`);
                    }
                    const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, Math.ceil(sampleCount * fieldSize / 8));
                    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_11__/* .Bitstream */ ._(bytes);
                    for (let i = 0; i < sampleCount; i++) {
                        const sampleSize = bitstream.readBits(fieldSize);
                        track.sampleTable.sampleSizes.push(sampleSize);
                    }
                    track.sampleTable.sampleCount = sampleCount;
                }
                ;
                break;
            case 'stss':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    track.sampleTable.keySampleIndices = [];
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entryCount; i++) {
                        const sampleIndex = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice) - 1; // Convert to 0-indexed
                        track.sampleTable.keySampleIndices.push(sampleIndex);
                    }
                    // We binary search this list, so it must be sorted
                    track.sampleTable.keySampleIndices.sort((a, b) => a - b);
                    if (track.sampleTable.keySampleIndices[0] !== 0) {
                        // Some files don't mark the first sample a key sample, which is basically almost always incorrect.
                        // Here, we correct for that mistake:
                        track.sampleTable.keySampleIndices.unshift(0);
                    }
                }
                ;
                break;
            case 'stsc':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4);
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    let skippedEntryCount = 0;
                    for (let i = 0; i < entryCount; i++) {
                        const startChunkIndex = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice) - 1; // Convert to 0-indexed
                        const samplesPerChunk = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const sampleDescriptionIndex = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const lastEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(track.sampleTable.sampleToChunk);
                        if (lastEntry && startChunkIndex <= lastEntry.startChunkIndex) {
                            // Keeping it would mess up the sample-to-chunk mapping and make chunk iteration blow up
                            skippedEntryCount++;
                            continue;
                        }
                        track.sampleTable.sampleToChunk.push({
                            startSampleIndex: -1,
                            startChunkIndex,
                            samplesPerChunk,
                            sampleDescriptionIndex,
                        });
                    }
                    if (skippedEntryCount > 0) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Skipped ${skippedEntryCount} invalid stsc entries whose chunk indices weren't strictly`
                            + ' increasing.');
                    }
                    let startSampleIndex = 0;
                    for (let i = 0; i < track.sampleTable.sampleToChunk.length; i++) {
                        track.sampleTable.sampleToChunk[i].startSampleIndex = startSampleIndex;
                        if (i < track.sampleTable.sampleToChunk.length - 1) {
                            const nextChunk = track.sampleTable.sampleToChunk[i + 1];
                            const chunkCount = nextChunk.startChunkIndex
                                - track.sampleTable.sampleToChunk[i].startChunkIndex;
                            startSampleIndex += chunkCount * track.sampleTable.sampleToChunk[i].samplesPerChunk;
                        }
                    }
                }
                ;
                break;
            case 'stco':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entryCount; i++) {
                        const chunkOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        track.sampleTable.chunkOffsets.push(chunkOffset);
                    }
                }
                ;
                break;
            case 'co64':
                {
                    const track = this.currentTrack;
                    if (!track) {
                        break;
                    }
                    if (!track.sampleTable) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entryCount; i++) {
                        const chunkOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                        track.sampleTable.chunkOffsets.push(chunkOffset);
                    }
                }
                ;
                break;
            case 'mvex':
                {
                    this.isFragmented = true;
                    this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                }
                ;
                break;
            case 'mehd':
                {
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    const fragmentDuration = version === 1 ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice) : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    this.movieDurationInTimescale = fragmentDuration;
                }
                ;
                break;
            case 'trex':
                {
                    slice.skip(4); // Version + flags
                    const trackId = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const defaultSampleDescriptionIndex = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const defaultSampleDuration = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const defaultSampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const defaultSampleFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    // We store these separately rather than in the tracks since the tracks may not exist yet
                    this.fragmentTrackDefaults.set(trackId, {
                        trackId,
                        defaultSampleDescriptionIndex,
                        defaultSampleDuration,
                        defaultSampleSize,
                        defaultSampleFlags,
                    });
                }
                ;
                break;
            case 'tfra':
                {
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    const trackId = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const track = this.idToTrack.get(trackId);
                    if (!track) {
                        break;
                    }
                    const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const lengthSizeOfTrafNum = (word & 0b110000) >> 4;
                    const lengthSizeOfTrunNum = (word & 0b001100) >> 2;
                    const lengthSizeOfSampleNum = word & 0b000011;
                    const functions = [_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo, _reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH, _reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2, _reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN];
                    const readTrafNum = functions[lengthSizeOfTrafNum];
                    const readTrunNum = functions[lengthSizeOfTrunNum];
                    const readSampleNum = functions[lengthSizeOfSampleNum];
                    const numberOfEntries = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < numberOfEntries; i++) {
                        const time = version === 1 ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice) : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        const moofOffset = version === 1 ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice) : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        readTrafNum(slice); // Not used
                        const trunNumber = readTrunNum(slice);
                        const sampleNumber = readSampleNum(slice);
                        if (trunNumber >= 1 && sampleNumber >= 1) {
                            track.fragmentLookupTable.push({
                                timestamp: time,
                                moofOffset,
                                trunNumber,
                                sampleNumber,
                            });
                        }
                        else {
                            // Invalid
                        }
                    }
                    // The table gets sorted and deduplicated once all metadata has been read
                }
                ;
                break;
            case 'moof':
                {
                    if (this.currentFragment) {
                        break; // Nested moof boxes make no sense
                    }
                    this.currentFragment = {
                        moofOffset: startPos,
                        moofSize: boxInfo.totalSize,
                        implicitBaseDataOffset: startPos,
                        trackData: new Map(),
                        psshBoxes: [],
                        sampleCount: 0,
                    };
                    try {
                        this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    }
                    catch (error) {
                        this.currentFragment = null;
                        throw error;
                    }
                    finally {
                        this.currentTrack = null;
                        this.currentFragmentTrackState = null;
                    }
                }
                ;
                break;
            case 'traf':
                {
                    if (!this.currentFragment || this.isReadingTraf) {
                        break;
                    }
                    this.isReadingTraf = true;
                    try {
                        this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    }
                    finally {
                        this.isReadingTraf = false;
                    }
                    const fragmentTrackState = this.currentFragmentTrackState;
                    this.currentFragmentTrackState = null;
                    // It is possible that there is no current track, for example when we don't care about the track
                    // referenced in the track fragment header.
                    if (this.currentTrack) {
                        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(fragmentTrackState);
                        const trackData = this.currentFragment.trackData.get(this.currentTrack.id);
                        cond: if (trackData) {
                            if (trackData.samples.length === 0) {
                                // Don't associate the fragment with the track if it has no samples, this simplifies
                                // other code
                                this.currentFragment.trackData.delete(this.currentTrack.id);
                                break cond;
                            }
                            trackData.presentationTimestamps = trackData.samples
                                .map((x, i) => ({ presentationTimestamp: x.presentationTimestamp, sampleIndex: i }))
                                .sort((a, b) => a.presentationTimestamp - b.presentationTimestamp);
                            for (let i = 0; i < trackData.presentationTimestamps.length; i++) {
                                const currentEntry = trackData.presentationTimestamps[i];
                                const currentSample = trackData.samples[currentEntry.sampleIndex];
                                if (trackData.firstKeyFrameTimestamp === null && currentSample.isKeyFrame) {
                                    trackData.firstKeyFrameTimestamp = currentSample.presentationTimestamp;
                                }
                                if (i < trackData.presentationTimestamps.length - 1) {
                                    // Update sample durations based on presentation order
                                    const nextEntry = trackData.presentationTimestamps[i + 1];
                                    const duration = nextEntry.presentationTimestamp - currentEntry.presentationTimestamp;
                                    currentSample.duration = duration;
                                }
                            }
                            const firstSample = trackData.samples[trackData.presentationTimestamps[0].sampleIndex];
                            const lastSample = trackData.samples[(0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(trackData.presentationTimestamps).sampleIndex];
                            trackData.startTimestamp = firstSample.presentationTimestamp;
                            trackData.endTimestamp = lastSample.presentationTimestamp + lastSample.duration;
                            trackData.endDecodeTimestamp = fragmentTrackState.currentTimestamp;
                            if (fragmentTrackState.startTimestamp !== null) {
                                offsetFragmentTrackDataByTimestamp(trackData, fragmentTrackState.startTimestamp);
                                trackData.startTimestampIsFinal = true;
                            }
                            // Transfer the buffered saiz+saio state onto the track data, so readFragment can resolve it
                            // once all boxes are parsed. Only relevant if senc wasn't already used to populate samples.
                            if (fragmentTrackState.encryptionAuxInfo && !trackData.samples[0].encryption) {
                                trackData.encryptionAuxInfo = fragmentTrackState.encryptionAuxInfo;
                            }
                        }
                        this.currentTrack = null;
                    }
                }
                ;
                break;
            case 'pssh':
                {
                    if (this.input._formatOptions.isobmff?._suppressPsshParsing) {
                        break;
                    }
                    const psshBox = (0,_isobmff_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .parsePsshBoxContents */ .j1)((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize));
                    if (this.currentFragment) {
                        this.currentFragment.psshBoxes.push(psshBox);
                    }
                    else if (!this.currentTrack) {
                        this.psshBoxes.push(psshBox);
                    }
                }
                ;
                break;
            case 'tfhd':
                {
                    // Only the first tfhd of a traf counts; anywhere else, there'd be no traf to finish the track data
                    if (!this.currentFragment || !this.isReadingTraf || this.currentFragmentTrackState) {
                        break;
                    }
                    slice.skip(1); // Version
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    const baseDataOffsetPresent = Boolean(flags & 0x000001);
                    const sampleDescriptionIndexPresent = Boolean(flags & 0x000002);
                    const defaultSampleDurationPresent = Boolean(flags & 0x000008);
                    const defaultSampleSizePresent = Boolean(flags & 0x000010);
                    const defaultSampleFlagsPresent = Boolean(flags & 0x000020);
                    const durationIsEmpty = Boolean(flags & 0x010000);
                    const defaultBaseIsMoof = Boolean(flags & 0x020000);
                    const trackId = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const defaults = this.fragmentTrackDefaults.get(trackId);
                    // Even tracks we ignore get this state, since their data still shifts the implicit base data offset
                    const fragmentTrackState = {
                        baseDataOffset: this.currentFragment.implicitBaseDataOffset,
                        sampleDescriptionIndex: defaults?.defaultSampleDescriptionIndex ?? null,
                        defaultSampleDuration: defaults?.defaultSampleDuration ?? null,
                        defaultSampleSize: defaults?.defaultSampleSize ?? null,
                        defaultSampleFlags: defaults?.defaultSampleFlags ?? null,
                        startTimestamp: null,
                        encryptionAuxInfo: null,
                        currentOffset: null,
                        currentTimestamp: 0,
                    };
                    this.currentFragmentTrackState = fragmentTrackState;
                    if (baseDataOffsetPresent) {
                        fragmentTrackState.baseDataOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                    }
                    else if (defaultBaseIsMoof) {
                        fragmentTrackState.baseDataOffset = this.currentFragment.moofOffset;
                    }
                    if (sampleDescriptionIndexPresent) {
                        fragmentTrackState.sampleDescriptionIndex = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    if (defaultSampleDurationPresent) {
                        fragmentTrackState.defaultSampleDuration = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    if (defaultSampleSizePresent) {
                        fragmentTrackState.defaultSampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    if (defaultSampleFlagsPresent) {
                        fragmentTrackState.defaultSampleFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    if (durationIsEmpty) {
                        fragmentTrackState.defaultSampleDuration = 0;
                    }
                    const track = this.idToTrack.get(trackId);
                    if (!track) {
                        // We don't care about this track
                        break;
                    }
                    if (this.currentFragment.trackData.has(trackId)) {
                        // Note that we don't actually skip the parsing of the trun. We can't, because it's necessary for
                        // incrementing the data offset.
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn(`Multiple traf boxes for track ${trackId} in the same moof box; ignoring the samples of all but`
                            + ' the first.');
                        break;
                    }
                    this.currentTrack = track;
                }
                ;
                break;
            case 'tfdt':
                {
                    if (!this.currentFragmentTrackState) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    slice.skip(3); // Flags
                    const baseMediaDecodeTime = version === 0 ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice) : (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice);
                    this.currentFragmentTrackState.startTimestamp = baseMediaDecodeTime;
                }
                ;
                break;
            case 'trun':
                {
                    const fragmentTrackState = this.currentFragmentTrackState;
                    if (!fragmentTrackState || !this.currentFragment) {
                        break;
                    }
                    // Can be null if we don't care about the track (still needs parsing tho)
                    const track = this.currentTrack;
                    slice.skip(1); // Version
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    const dataOffsetPresent = Boolean(flags & 0x000001);
                    const firstSampleFlagsPresent = Boolean(flags & 0x000004);
                    const sampleDurationPresent = Boolean(flags & 0x000100);
                    const sampleSizePresent = Boolean(flags & 0x000200);
                    const sampleFlagsPresent = Boolean(flags & 0x000400);
                    const sampleCompositionTimeOffsetsPresent = Boolean(flags & 0x000800);
                    const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const { defaultSampleDuration, defaultSampleSize, defaultSampleFlags } = fragmentTrackState;
                    if (sampleCount > 0
                        && ((!sampleDurationPresent && defaultSampleDuration === null)
                            || (!sampleSizePresent && defaultSampleSize === null)
                            || (!sampleFlagsPresent && defaultSampleFlags === null))) {
                        throw new Error('Invalid trun box: sample values are missing and there are no defaults.');
                    }
                    this.currentFragment.sampleCount += sampleCount;
                    if (this.currentFragment.sampleCount > 2 ** 20) {
                        // Safety measure
                        throw new Error('Too many (> 2^20) samples in fragment.');
                    }
                    let dataOffset = null;
                    if (dataOffsetPresent) {
                        dataOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI32Be */ .Ar)(slice);
                    }
                    let firstSampleFlags = null;
                    if (firstSampleFlagsPresent) {
                        firstSampleFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    }
                    // "If the data-offset is not present, then the data for this run starts immediately after the data of
                    // the previous run, or at the base-data-offset defined by the track fragment header if this is the
                    // first run in a track fragment"
                    let currentOffset = dataOffset !== null
                        ? fragmentTrackState.baseDataOffset + dataOffset
                        : fragmentTrackState.currentOffset ?? fragmentTrackState.baseDataOffset;
                    let trackData = null;
                    if (track) {
                        trackData = this.currentFragment.trackData.get(track.id) ?? null;
                        if (!trackData) {
                            trackData = {
                                track,
                                startTimestamp: 0,
                                endTimestamp: 0,
                                endDecodeTimestamp: 0,
                                firstKeyFrameTimestamp: null,
                                samples: [],
                                presentationTimestamps: [],
                                startTimestampIsFinal: false,
                                trunSampleCounts: [],
                                encryptionAuxInfo: null,
                            };
                            this.currentFragment.trackData.set(track.id, trackData);
                        }
                        trackData.trunSampleCounts.push(sampleCount);
                    }
                    for (let i = 0; i < sampleCount; i++) {
                        let sampleDuration;
                        if (sampleDurationPresent) {
                            sampleDuration = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        }
                        else {
                            sampleDuration = defaultSampleDuration;
                        }
                        let sampleSize;
                        if (sampleSizePresent) {
                            sampleSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        }
                        else {
                            sampleSize = defaultSampleSize;
                        }
                        let sampleFlags;
                        if (sampleFlagsPresent) {
                            sampleFlags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        }
                        else {
                            sampleFlags = defaultSampleFlags;
                        }
                        if (i === 0 && firstSampleFlags !== null) {
                            sampleFlags = firstSampleFlags;
                        }
                        let sampleCompositionTimeOffset = 0;
                        if (sampleCompositionTimeOffsetsPresent) {
                            // Technically unsigned for version 0, but some writers write signed values here without
                            // changing the version. Since the large unsigned values make little sense anyway, it should be
                            // safe to do this.
                            sampleCompositionTimeOffset = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readI32Be */ .Ar)(slice);
                        }
                        trackData?.samples.push({
                            presentationTimestamp: fragmentTrackState.currentTimestamp + sampleCompositionTimeOffset,
                            duration: sampleDuration,
                            byteOffset: currentOffset,
                            byteSize: sampleSize,
                            isKeyFrame: !(sampleFlags & 0x00010000),
                            encryption: null,
                        });
                        currentOffset += sampleSize;
                        fragmentTrackState.currentTimestamp += sampleDuration;
                    }
                    fragmentTrackState.currentOffset = currentOffset;
                    this.currentFragment.implicitBaseDataOffset = currentOffset;
                }
                ;
                break;
            case 'saiz':
                {
                    // Sample Auxiliary Information Sizes - per-sample sizes of (typically) the encryption aux info.
                    const track = this.currentTrack;
                    if (!track || !track.encryptionInfo) {
                        break;
                    }
                    slice.skip(1); // Version
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    if (flags & 0x01) {
                        const auxInfoType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                        const auxInfoTypeParam = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        if (auxInfoType !== track.encryptionInfo.scheme || auxInfoTypeParam !== 0) {
                            // Not the encryption aux info
                            break;
                        }
                    }
                    const defaultSampleInfoSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    let sampleSizes = null;
                    if (defaultSampleInfoSize === 0 && sampleCount > 0) {
                        sampleSizes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, sampleCount);
                    }
                    const aux = getOrCreateEncryptionAuxInfo(track, this.currentFragmentTrackState);
                    aux.defaultSampleInfoSize = defaultSampleInfoSize;
                    aux.sampleSizes = sampleSizes;
                    aux.sampleCount = sampleCount;
                }
                ;
                break;
            case 'saio':
                {
                    // Sample Auxiliary Information Offsets - file offset(s) where the aux info lives.
                    const track = this.currentTrack;
                    if (!track || !track.encryptionInfo) {
                        break;
                    }
                    const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU8 */ .eo)(slice);
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    if (flags & 0x01) {
                        const auxInfoType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 4);
                        const auxInfoTypeParam = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        if (auxInfoType !== track.encryptionInfo.scheme || auxInfoTypeParam !== 0) {
                            break;
                        }
                    }
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    if (entryCount === 0) {
                        break;
                    }
                    if (entryCount > 1) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_13__/* .Logging */ .y._warn('Multiple saio entries are not supported; using the first offset only.');
                    }
                    let offset = version === 0 ? (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice) : Number((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU64Be */ .th)(slice));
                    // Per ISO/IEC 14496-12: when saio is inside a traf, offsets are relative to its base data offset
                    if (this.currentFragment) {
                        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.currentFragmentTrackState);
                        offset += this.currentFragmentTrackState.baseDataOffset;
                    }
                    const aux = getOrCreateEncryptionAuxInfo(track, this.currentFragmentTrackState);
                    aux.offset = offset;
                }
                ;
                break;
            case 'senc':
                {
                    // Per-sample encryption info inside a 'traf'. Holds per-sample IV and optional subsample breakdown
                    // for CENC-protected samples
                    const track = this.currentTrack;
                    if (!track || !track.encryptionInfo) {
                        break;
                    }
                    const trackData = this.currentFragment?.trackData.get(track.id);
                    if (!trackData) {
                        break;
                    }
                    slice.skip(1); // Version
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU24Be */ .n2)(slice);
                    const useSubsamples = Boolean(flags & 0x000002);
                    const sampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const ivSize = track.encryptionInfo.defaultPerSampleIvSize;
                    if (ivSize === null) {
                        throw new Error('Invalid file: encrypted track is missing its tenc box.');
                    }
                    for (let i = 0; i < Math.min(sampleCount, trackData.samples.length); i++) {
                        // Normalize the IV to 16 bytes so downstream code can assume a full-length buffer. For CTR with
                        // an 8-byte per-sample IV the lower 8 bytes are zero (that's the CENC spec's block counter start);
                        // for CBC/cbcs the IV is always 16 bytes by spec.
                        const iv = new Uint8Array(16);
                        if (ivSize > 0) {
                            iv.set((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, ivSize), 0);
                        }
                        else if (track.encryptionInfo.defaultConstantIv) {
                            iv.set(track.encryptionInfo.defaultConstantIv, 0);
                        }
                        else {
                            throw new Error('Invalid file: encrypted sample has no IV.');
                        }
                        let subsamples = null;
                        if (useSubsamples) {
                            const subsampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                            subsamples = [];
                            for (let j = 0; j < subsampleCount; j++) {
                                const clearLen = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                                const protectedLen = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                                subsamples.push({ clearLen, protectedLen });
                            }
                        }
                        const sample = trackData.samples[i];
                        sample.encryption = { iv, subsamples };
                    }
                }
                ;
                break;
            // Metadata section
            // https://exiftool.org/TagNames/QuickTime.html
            // https://mp4workshop.com/about
            case 'udta':
                { // Contains either movie metadata or track metadata
                    const iterator = this.iterateContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    for (const { boxInfo, slice } of iterator) {
                        if (boxInfo.name !== 'meta' && !this.currentTrack) {
                            const startPos = slice.filePos;
                            this.metadataTags.raw ??= {};
                            if (boxInfo.name[0] === '©') {
                                // https://mp4workshop.com/about
                                // Box name starting with © indicates "international text"
                                this.metadataTags.raw[boxInfo.name] ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                            }
                            else {
                                this.metadataTags.raw[boxInfo.name] ??= (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize);
                            }
                            slice.filePos = startPos;
                        }
                        switch (boxInfo.name) {
                            case 'meta':
                                {
                                    slice.skip(-boxInfo.headerSize);
                                    this.traverseBox(slice);
                                }
                                ;
                                break;
                            case '©nam':
                                {
                                    // Unlike name, ©nam holds international text
                                    if (this.currentTrack) {
                                        this.currentTrack.name = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                    else {
                                        this.metadataTags.title ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case 'name':
                                {
                                    if (this.currentTrack) {
                                        this.currentTrack.name = _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .textDecoder */ .su.decode((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, boxInfo.contentSize));
                                    }
                                    else {
                                        this.metadataTags.title ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©des':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.description ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©ART':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.artist ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©alb':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.album ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case 'albr':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.albumArtist ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©gen':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.genre ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©day':
                                {
                                    if (!this.currentTrack) {
                                        const date = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .parseIsoSuffix */ .G4)((0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice));
                                        if (date) {
                                            this.metadataTags.date ??= date;
                                        }
                                    }
                                }
                                ;
                                break;
                            case '©cmt':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.comment ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                            case '©lyr':
                                {
                                    if (!this.currentTrack) {
                                        this.metadataTags.lyrics ??= (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readMetadataStringShort */ .$L)(slice);
                                    }
                                }
                                ;
                                break;
                        }
                    }
                }
                ;
                break;
            case 'meta':
                {
                    if (this.currentTrack) {
                        break; // Only care about movie-level metadata for now
                    }
                    // The 'meta' box comes in two flavors, one with flags/version and one without. To know which is which,
                    // let's read the next 4 bytes, which are either the version or the size of the first subbox.
                    const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    const isQuickTime = word !== 0;
                    this.currentMetadataKeys = new Map();
                    if (isQuickTime) {
                        this.readContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    }
                    else {
                        this.readContiguousBoxes(slice.slice(contentStartPos + 4, boxInfo.contentSize - 4));
                    }
                    this.currentMetadataKeys = null;
                }
                ;
                break;
            case 'keys':
                {
                    if (!this.currentMetadataKeys) {
                        break;
                    }
                    slice.skip(4); // Version + flags
                    const entryCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                    for (let i = 0; i < entryCount; i++) {
                        const keySize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                        if (keySize < 8) {
                            throw new Error('Invalid keys box: key size must be at least 8.');
                        }
                        slice.skip(4); // Key namespace
                        const keyName = _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .textDecoder */ .su.decode((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, keySize - 8));
                        this.currentMetadataKeys.set(i + 1, keyName);
                    }
                }
                ;
                break;
            case 'ilst':
                {
                    if (!this.currentMetadataKeys) {
                        break;
                    }
                    const iterator = this.iterateContiguousBoxes(slice.slice(contentStartPos, boxInfo.contentSize));
                    for (const { boxInfo, slice } of iterator) {
                        let metadataKey = boxInfo.name;
                        // Interpret the box name as a u32be
                        const nameAsNumber = (metadataKey.charCodeAt(0) << 24)
                            + (metadataKey.charCodeAt(1) << 16)
                            + (metadataKey.charCodeAt(2) << 8)
                            + metadataKey.charCodeAt(3);
                        if (this.currentMetadataKeys.has(nameAsNumber)) {
                            // An entry exists for this number
                            metadataKey = this.currentMetadataKeys.get(nameAsNumber);
                        }
                        const data = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readDataBox */ .Cp)(slice);
                        this.metadataTags.raw ??= {};
                        this.metadataTags.raw[metadataKey] ??= data;
                        switch (metadataKey) {
                            case '©nam':
                            case 'titl':
                            case 'com.apple.quicktime.title':
                            case 'title':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.title ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©des':
                            case 'desc':
                            case 'dscp':
                            case 'com.apple.quicktime.description':
                            case 'description':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.description ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©ART':
                            case 'com.apple.quicktime.artist':
                            case 'artist':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.artist ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©alb':
                            case 'albm':
                            case 'com.apple.quicktime.album':
                            case 'album':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.album ??= data;
                                    }
                                }
                                ;
                                break;
                            case 'aART':
                            case 'album_artist':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.albumArtist ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©cmt':
                            case 'com.apple.quicktime.comment':
                            case 'comment':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.comment ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©gen':
                            case 'gnre':
                            case 'com.apple.quicktime.genre':
                            case 'genre':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.genre ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©lyr':
                            case 'lyrics':
                                {
                                    if (typeof data === 'string') {
                                        this.metadataTags.lyrics ??= data;
                                    }
                                }
                                ;
                                break;
                            case '©day':
                            case 'rldt':
                            case 'com.apple.quicktime.creationdate':
                            case 'date':
                                {
                                    if (typeof data === 'string') {
                                        const date = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .parseIsoSuffix */ .G4)(data);
                                        if (date) {
                                            this.metadataTags.date ??= date;
                                        }
                                    }
                                }
                                ;
                                break;
                            case 'tmpo':
                                {
                                    if (data instanceof Uint8Array && data.length >= 2) {
                                        const bpm = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .toDataView */ .Zc)(data).getInt16(0, false);
                                        if (bpm > 0) {
                                            this.metadataTags.beatsPerMinute ??= bpm;
                                        }
                                    }
                                }
                                ;
                                break;
                            case 'covr':
                            case 'com.apple.quicktime.artwork':
                                {
                                    if (data instanceof _metadata_js__WEBPACK_IMPORTED_MODULE_9__/* .RichImageData */ .sF) {
                                        this.metadataTags.images ??= [];
                                        this.metadataTags.images.push({
                                            data: data.data,
                                            kind: 'coverFront',
                                            mimeType: data.mimeType,
                                        });
                                    }
                                    else if (data instanceof Uint8Array) {
                                        this.metadataTags.images ??= [];
                                        this.metadataTags.images.push({
                                            data,
                                            kind: 'coverFront',
                                            mimeType: 'image/*',
                                        });
                                    }
                                }
                                ;
                                break;
                            case 'track':
                                {
                                    if (typeof data === 'string') {
                                        const parts = data.split('/');
                                        const trackNum = Number.parseInt(parts[0], 10);
                                        const tracksTotal = parts[1] && Number.parseInt(parts[1], 10);
                                        if (Number.isInteger(trackNum) && trackNum > 0) {
                                            this.metadataTags.trackNumber ??= trackNum;
                                        }
                                        if (tracksTotal && Number.isInteger(tracksTotal) && tracksTotal > 0) {
                                            this.metadataTags.tracksTotal ??= tracksTotal;
                                        }
                                    }
                                }
                                ;
                                break;
                            case 'trkn':
                                {
                                    if (data instanceof Uint8Array && data.length >= 6) {
                                        const view = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .toDataView */ .Zc)(data);
                                        const trackNumber = view.getUint16(2, false);
                                        const tracksTotal = view.getUint16(4, false);
                                        if (trackNumber > 0) {
                                            this.metadataTags.trackNumber ??= trackNumber;
                                        }
                                        if (tracksTotal > 0) {
                                            this.metadataTags.tracksTotal ??= tracksTotal;
                                        }
                                    }
                                }
                                ;
                                break;
                            case 'disc':
                            case 'disk':
                                {
                                    if (data instanceof Uint8Array && data.length >= 6) {
                                        const view = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .toDataView */ .Zc)(data);
                                        const discNumber = view.getUint16(2, false);
                                        const discNumberMax = view.getUint16(4, false);
                                        if (discNumber > 0) {
                                            this.metadataTags.discNumber ??= discNumber;
                                        }
                                        if (discNumberMax > 0) {
                                            this.metadataTags.discsTotal ??= discNumberMax;
                                        }
                                    }
                                }
                                ;
                                break;
                        }
                    }
                }
                ;
                break;
        }
        slice.filePos = boxEndPos;
        return true;
    }
}
class IsobmffTrackBacking {
    constructor(internalTrack) {
        this.internalTrack = internalTrack;
        this.packetToSampleIndex = new WeakMap();
        this.packetToFragmentLocation = new WeakMap();
        this.nextEac3Frames = new WeakMap();
    }
    getNumber() {
        const demuxer = this.internalTrack.demuxer;
        const trackType = this.internalTrack.trackBacking.getType();
        let number = 0;
        for (const track of demuxer.tracks) {
            if (track.trackBacking.getType() === trackType) {
                number++;
            }
            if (track === this.internalTrack) {
                break;
            }
        }
        return number;
    }
    getCodec() {
        throw new Error('Not implemented on base class.');
    }
    getInternalCodecId() {
        return this.internalTrack.internalCodecId;
    }
    getName() {
        return this.internalTrack.name;
    }
    getLanguageCode() {
        return this.internalTrack.languageCode;
    }
    getTimeResolution() {
        return this.internalTrack.timescale;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getDisposition() {
        return this.internalTrack.disposition;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return this.internalTrack.maxBitrate;
    }
    getAverageBitrate() {
        return this.internalTrack.avgBitrate;
    }
    async getDurationFromMetadata() {
        const track = this.internalTrack;
        if (track.durationInMediaTimescale <= 0) {
            // The duration is often zero for fragmented files for example; return `null` to signal that the duration
            // must be computed instead.
            return null;
        }
        if (track.demuxer.isFragmented && track.demuxer.getSampleTableForTrack(track).sampleCount > 0) {
            // The duration only covers the samples in the moov box and not the fragments that follow
            return null;
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(track.trackBacking);
        const firstPacket = await track.trackBacking.getFirstPacket({ metadataOnly: true });
        return (firstPacket?.timestamp ?? 0) + track.durationInMediaTimescale / track.timescale;
    }
    async getLiveRefreshInterval() {
        return null;
    }
    async getFirstPacket(options) {
        const regularPacket = await this.fetchPacketForSampleIndex(0, options);
        if (regularPacket || !this.internalTrack.demuxer.isFragmented) {
            // If there's a non-fragmented packet, always prefer that
            return regularPacket;
        }
        return this.fetchFirstFragmentedPacket(false, options);
    }
    mapTimestampIntoTimescale(timestamp) {
        // Do a little rounding to catch cases where the result is very close to an integer. If it is, it's likely
        // that the number was originally an integer divided by the timescale. For stability, it's best
        // to return the integer in this case.
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .roundIfAlmostInteger */ .aI)(timestamp * this.internalTrack.timescale) + this.internalTrack.editListOffset;
    }
    async getPacket(timestamp, options) {
        const timestampInTimescale = this.mapTimestampIntoTimescale(timestamp);
        const sampleTable = this.internalTrack.demuxer.getSampleTableForTrack(this.internalTrack);
        const sampleIndex = getSampleIndexForTimestamp(sampleTable, timestampInTimescale);
        const regularPacket = await this.fetchPacketForSampleIndex(sampleIndex, options, timestampInTimescale);
        if (!this.internalTrack.demuxer.isFragmented) {
            return regularPacket;
        }
        const fragmentedPacket = await this.performFragmentedLookup(null, (fragment) => {
            const trackData = fragment.trackData.get(this.internalTrack.id);
            if (!trackData) {
                return { sampleIndex: -1, correctSampleFound: false };
            }
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(trackData.presentationTimestamps, timestampInTimescale, x => x.presentationTimestamp);
            const sampleIndex = index !== -1 ? trackData.presentationTimestamps[index].sampleIndex : -1;
            const correctSampleFound = index !== -1 && timestampInTimescale < trackData.endTimestamp;
            return { sampleIndex, correctSampleFound };
        }, timestampInTimescale, timestampInTimescale, options);
        if (!regularPacket || !fragmentedPacket) {
            return regularPacket ?? fragmentedPacket;
        }
        // The closer one wins
        return regularPacket.timestamp > fragmentedPacket.timestamp ? regularPacket : fragmentedPacket;
    }
    async getNextPacket(packet, options) {
        const nextEac3Frame = this.nextEac3Frames.get(packet);
        if (nextEac3Frame) {
            return nextEac3Frame;
        }
        const regularSampleIndex = this.packetToSampleIndex.get(packet);
        if (regularSampleIndex !== undefined) {
            // Prefer the non-fragmented packet
            const regularPacket = await this.fetchPacketForSampleIndex(regularSampleIndex + 1, options);
            if (regularPacket || !this.internalTrack.demuxer.isFragmented) {
                return regularPacket;
            }
            // The fragments come after the non-fragmented samples
            return this.fetchFirstFragmentedPacket(false, options);
        }
        const locationInFragment = this.packetToFragmentLocation.get(packet);
        if (locationInFragment === undefined) {
            throw new Error('Packet was not created from this track.');
        }
        return this.performFragmentedLookup(locationInFragment.fragment, (fragment) => {
            if (fragment === locationInFragment.fragment) {
                const trackData = fragment.trackData.get(this.internalTrack.id);
                if (locationInFragment.sampleIndex + 1 < trackData.samples.length) {
                    // We can simply take the next sample in the fragment
                    return {
                        sampleIndex: locationInFragment.sampleIndex + 1,
                        correctSampleFound: true,
                    };
                }
            }
            else {
                const trackData = fragment.trackData.get(this.internalTrack.id);
                if (trackData) {
                    return {
                        sampleIndex: 0,
                        correctSampleFound: true,
                    };
                }
            }
            return {
                sampleIndex: -1,
                correctSampleFound: false,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the lookup entries
        Infinity, options);
    }
    async getKeyPacket(timestamp, options) {
        const timestampInTimescale = this.mapTimestampIntoTimescale(timestamp);
        const sampleTable = this.internalTrack.demuxer.getSampleTableForTrack(this.internalTrack);
        const sampleIndex = getKeyframeSampleIndexForTimestamp(sampleTable, timestampInTimescale);
        const regularPacket = await this.fetchPacketForSampleIndex(sampleIndex, options, timestampInTimescale);
        if (!this.internalTrack.demuxer.isFragmented) {
            return regularPacket;
        }
        const fragmentedPacket = await this.performFragmentedLookup(null, (fragment) => {
            const trackData = fragment.trackData.get(this.internalTrack.id);
            if (!trackData) {
                return { sampleIndex: -1, correctSampleFound: false };
            }
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .findLastIndex */ .Kl)(trackData.presentationTimestamps, (x) => {
                const sample = trackData.samples[x.sampleIndex];
                return sample.isKeyFrame && x.presentationTimestamp <= timestampInTimescale;
            });
            const sampleIndex = index !== -1 ? trackData.presentationTimestamps[index].sampleIndex : -1;
            const correctSampleFound = index !== -1 && timestampInTimescale < trackData.endTimestamp;
            return { sampleIndex, correctSampleFound };
        }, timestampInTimescale, timestampInTimescale, options, true);
        if (!regularPacket || !fragmentedPacket) {
            return regularPacket ?? fragmentedPacket;
        }
        // The closer one wins
        return regularPacket.timestamp > fragmentedPacket.timestamp ? regularPacket : fragmentedPacket;
    }
    async getNextKeyPacket(packet, options) {
        const nextEac3Frame = this.nextEac3Frames.get(packet); // E-AC-3 frames are all key packets
        if (nextEac3Frame) {
            return nextEac3Frame;
        }
        const regularSampleIndex = this.packetToSampleIndex.get(packet);
        if (regularSampleIndex !== undefined) {
            // Prefer the non-fragmented packet
            const sampleTable = this.internalTrack.demuxer.getSampleTableForTrack(this.internalTrack);
            const nextKeyFrameSampleIndex = getNextKeyframeIndexForSample(sampleTable, regularSampleIndex);
            const regularPacket = await this.fetchPacketForSampleIndex(nextKeyFrameSampleIndex, options);
            if (regularPacket || !this.internalTrack.demuxer.isFragmented) {
                return regularPacket;
            }
            // The fragments come after the non-fragmented samples
            return this.fetchFirstFragmentedPacket(true, options);
        }
        const locationInFragment = this.packetToFragmentLocation.get(packet);
        if (locationInFragment === undefined) {
            throw new Error('Packet was not created from this track.');
        }
        return this.performFragmentedLookup(locationInFragment.fragment, (fragment) => {
            if (fragment === locationInFragment.fragment) {
                const trackData = fragment.trackData.get(this.internalTrack.id);
                for (let i = locationInFragment.sampleIndex + 1; i < trackData.samples.length; i++) {
                    if (trackData.samples[i].isKeyFrame) {
                        // We can simply take the next key frame in the fragment
                        return {
                            sampleIndex: i,
                            correctSampleFound: true,
                        };
                    }
                }
            }
            else {
                const trackData = fragment.trackData.get(this.internalTrack.id);
                if (trackData && trackData.firstKeyFrameTimestamp !== null) {
                    const keyFrameIndex = trackData.samples.findIndex(x => x.isKeyFrame);
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(keyFrameIndex !== -1); // There must be one
                    return {
                        sampleIndex: keyFrameIndex,
                        correctSampleFound: true,
                    };
                }
            }
            return {
                sampleIndex: -1,
                correctSampleFound: false,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the lookup entries
        Infinity, options);
    }
    fetchFirstFragmentedPacket(keyPacketsOnly, options) {
        return this.performFragmentedLookup(null, (fragment) => {
            const trackData = fragment.trackData.get(this.internalTrack.id);
            const sampleIndex = trackData?.samples.findIndex(x => !keyPacketsOnly || x.isKeyFrame) ?? -1;
            return {
                sampleIndex,
                correctSampleFound: sampleIndex !== -1,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the lookup entries
        Infinity, options);
    }
    async fetchPacketForSampleIndex(sampleIndex, options, searchTimestamp = -Infinity) {
        if (sampleIndex === -1) {
            return null;
        }
        const sampleTable = this.internalTrack.demuxer.getSampleTableForTrack(this.internalTrack);
        const sampleInfo = getSampleInfo(sampleTable, sampleIndex);
        if (!sampleInfo) {
            return null;
        }
        let data;
        if (options.metadataOnly && this.internalTrack.info?.codec !== 'eac3') { // E-AC-3 is split by its data
            data = _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T;
        }
        else {
            let slice = this.internalTrack.demuxer.reader.requestSlice(sampleInfo.sampleOffset, sampleInfo.sampleSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice) {
                return null; // Data is outside
            }
            data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, sampleInfo.sampleSize);
            if (this.internalTrack.encryptionInfo) {
                let sampleEncryption = null;
                if (this.internalTrack.encryptionAuxInfo) {
                    const entries = await resolveEncryptionAuxInfo(this.internalTrack.demuxer.reader, this.internalTrack.encryptionInfo, this.internalTrack.encryptionAuxInfo);
                    if (sampleIndex < entries.length) {
                        sampleEncryption = entries[sampleIndex];
                    }
                }
                sampleEncryption ??= getDefaultSampleEncryption(this.internalTrack.encryptionInfo);
                if (sampleEncryption) {
                    data = await decryptSample(this.internalTrack, sampleEncryption, data, null);
                }
            }
        }
        const timestamp = (sampleInfo.presentationTimestamp - this.internalTrack.editListOffset)
            / this.internalTrack.timescale;
        const duration = sampleInfo.duration / this.internalTrack.timescale;
        const packet = new _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .EncodedPacket */ .Z(data, sampleInfo.isKeyFrame ? 'key' : 'delta', timestamp, duration, sampleIndex, sampleInfo.sampleSize);
        if (this.internalTrack.info?.codec === 'eac3') {
            return this.splitEac3Sample(packet, options, searchTimestamp, this.packetToSampleIndex, sampleIndex);
        }
        this.packetToSampleIndex.set(packet, sampleIndex);
        return packet;
    }
    async fetchPacketInFragment(fragment, sampleIndex, options, searchTimestamp) {
        if (sampleIndex === -1) {
            return null;
        }
        const trackData = fragment.trackData.get(this.internalTrack.id);
        const fragmentSample = trackData.samples[sampleIndex];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(fragmentSample);
        let data;
        if (options.metadataOnly && this.internalTrack.info?.codec !== 'eac3') { // E-AC-3 is split by its data
            data = _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T;
        }
        else {
            let slice = this.internalTrack.demuxer.reader.requestSlice(fragmentSample.byteOffset, fragmentSample.byteSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice) {
                return null; // Data is outside
            }
            data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, fragmentSample.byteSize);
            if (this.internalTrack.encryptionInfo) {
                const sampleEncryption = fragmentSample.encryption
                    ?? getDefaultSampleEncryption(this.internalTrack.encryptionInfo);
                if (sampleEncryption) {
                    data = await decryptSample(this.internalTrack, sampleEncryption, data, fragment);
                }
            }
        }
        const timestamp = (fragmentSample.presentationTimestamp - this.internalTrack.editListOffset)
            / this.internalTrack.timescale;
        const duration = fragmentSample.duration / this.internalTrack.timescale;
        const packet = new _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .EncodedPacket */ .Z(data, fragmentSample.isKeyFrame ? 'key' : 'delta', timestamp, duration, fragment.moofOffset + sampleIndex, fragmentSample.byteSize);
        if (this.internalTrack.info?.codec === 'eac3') {
            return this.splitEac3Sample(packet, options, searchTimestamp, this.packetToFragmentLocation, {
                fragment,
                sampleIndex,
            });
        }
        this.packetToFragmentLocation.set(packet, { fragment, sampleIndex });
        return packet;
    }
    /** Looks for a packet in the fragments while trying to load as few fragments as possible to retrieve it. */
    async performFragmentedLookup(
    // The fragment where we start looking
    startFragment, 
    // This function returns the best-matching sample in a given fragment
    getMatchInFragment, 
    // The timestamp with which we can search the lookup table
    searchTimestamp, 
    // The timestamp for which we know the correct sample will not come after it
    latestTimestamp, options, 
    // Whether the match must be a key frame, so that position cache entries without one can be skipped
    requireKeyFrame = false) {
        const { demuxer, fragmentLookupTable, fragmentPositionCache } = this.internalTrack;
        let bestFragment = null;
        let bestSampleIndex = -1;
        if (startFragment) {
            const { sampleIndex, correctSampleFound } = getMatchInFragment(startFragment);
            if (correctSampleFound) {
                return this.fetchPacketInFragment(startFragment, sampleIndex, options, searchTimestamp);
            }
            if (sampleIndex !== -1) {
                bestFragment = startFragment;
                bestSampleIndex = sampleIndex;
            }
        }
        // Search for a lookup entry; this way, we won't need to start searching from the start of the file
        // but can jump right into the correct fragment (or at least nearby).
        let lookupEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(fragmentLookupTable, searchTimestamp, x => x.timestamp);
        // Fragments read during the lookup land after this index, so it stays valid
        let positionCacheIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(fragmentPositionCache, searchTimestamp, x => x.startTimestamp);
        // The position for which we know the correct sample will not come after it
        let stopPos = Infinity;
        while (true) {
            // Skip lookup entries pointing into fragments we've already scanned
            while (lookupEntryIndex !== -1 && fragmentLookupTable[lookupEntryIndex].moofOffset >= stopPos) {
                lookupEntryIndex--;
            }
            while (positionCacheIndex !== -1
                && (fragmentPositionCache[positionCacheIndex].moofOffset >= stopPos
                    || (requireKeyFrame && !fragmentPositionCache[positionCacheIndex].hasKeyFrame))) {
                positionCacheIndex--;
            }
            const lookupEntryPosition = Math.max(fragmentLookupTable[lookupEntryIndex]?.moofOffset ?? 0, fragmentPositionCache[positionCacheIndex]?.moofOffset ?? 0) || null;
            let currentPos;
            let currentFragment = null;
            if (!startFragment) {
                currentPos = lookupEntryPosition ?? 0;
            }
            else {
                if (lookupEntryPosition === null || startFragment.moofOffset >= lookupEntryPosition) {
                    currentPos = startFragment.moofOffset + startFragment.moofSize;
                    currentFragment = startFragment;
                }
                else {
                    // Use the lookup entry
                    currentPos = lookupEntryPosition;
                }
            }
            const scanStartPos = currentFragment ? currentFragment.moofOffset : currentPos;
            while (currentPos < stopPos) {
                if (currentFragment) {
                    const trackData = currentFragment.trackData.get(this.internalTrack.id);
                    if (trackData && trackData.startTimestamp > latestTimestamp) {
                        // We're already past the upper bound, no need to keep searching
                        break;
                    }
                    currentFragment = null; // So we don't process it again next iteration
                }
                const summary = demuxer.fragmentSummaries.get(currentPos);
                if (summary && !summary.trackIds.has(this.internalTrack.id)) {
                    // We've read this fragment before and know it has nothing for this track, so let's not read it
                    // again
                    currentPos += summary.moofSize;
                    continue;
                }
                // Load the header
                let slice = demuxer.reader.requestSliceRange(currentPos, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_BOX_HEADER_SIZE */ .ZM, _isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_BOX_HEADER_SIZE */ .Xk);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    break;
                const boxStartPos = currentPos;
                const boxInfo = (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readBoxHeader */ .Vl)(slice);
                if (!boxInfo) {
                    break;
                }
                if (boxInfo.name === 'moof') {
                    currentFragment = await demuxer.readFragment(boxStartPos);
                    if (!currentFragment) {
                        break;
                    }
                    const { sampleIndex, correctSampleFound } = getMatchInFragment(currentFragment);
                    if (correctSampleFound) {
                        return this.fetchPacketInFragment(currentFragment, sampleIndex, options, searchTimestamp);
                    }
                    if (sampleIndex !== -1) {
                        bestFragment = currentFragment;
                        bestSampleIndex = sampleIndex;
                    }
                }
                currentPos = boxStartPos + boxInfo.totalSize;
            }
            if (lookupEntryPosition === null || (bestFragment && bestFragment.moofOffset >= lookupEntryPosition)) {
                break;
            }
            // We found a lookup entry but no fragment from there on that satisfied the match. In this case, let's
            // search again from the lookup entry preceding the fragments we just scanned.
            stopPos = scanStartPos; // So we don't read the same fragments again
            startFragment = null;
        }
        if (bestFragment) {
            // If we finished looping but didn't find a perfect match, still return the best match we found
            return this.fetchPacketInFragment(bestFragment, bestSampleIndex, options, searchTimestamp);
        }
        return null;
    }
    splitEac3Sample(samplePacket, options, searchTimestamp, locations, location) {
        // An MP4 sample holds six blocks' worth of E-AC-3 frames (ETSI TS 102 366, Annex F), but a packet is one frame
        const info = this.internalTrack.info;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(info?.type === 'audio');
        const frames = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .splitEac3AudioFrames */ .J)(samplePacket.data) ?? [{
                offset: 0,
                size: samplePacket.data.byteLength,
                blockCount: 6,
            }];
        const searchTimestampInSeconds = (searchTimestamp - this.internalTrack.editListOffset)
            / this.internalTrack.timescale;
        let match = null;
        let previousPacket = null;
        let blocksBefore = 0;
        for (let i = 0; i < frames.length; i++) {
            const frame = frames[i];
            const timestamp = samplePacket.timestamp + 256 * blocksBefore / info.sampleRate;
            const duration = frames.length === 1 ? samplePacket.duration : 256 * frame.blockCount / info.sampleRate;
            const packet = new _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .EncodedPacket */ .Z(options.metadataOnly
                ? _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T
                : samplePacket.data.subarray(frame.offset, frame.offset + frame.size), 'key', timestamp, duration, 8 * samplePacket.sequenceNumber + i, frame.size);
            locations.set(packet, location);
            if (previousPacket) {
                this.nextEac3Frames.set(previousPacket, packet);
            }
            if (i === 0 || timestamp <= searchTimestampInSeconds) {
                match = packet;
            }
            previousPacket = packet;
            blocksBefore += frame.blockCount;
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(match);
        return match;
    }
}
class IsobmffVideoTrackBacking extends IsobmffTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
        this.decoderConfigPromise = null;
    }
    getType() {
        return 'video';
    }
    getCodec() {
        return this.internalTrack.info.codec;
    }
    getCodedWidth() {
        return this.internalTrack.info.width;
    }
    getCodedHeight() {
        return this.internalTrack.info.height;
    }
    getSquarePixelWidth() {
        return this.internalTrack.info.squarePixelWidth;
    }
    getSquarePixelHeight() {
        return this.internalTrack.info.squarePixelHeight;
    }
    getTransformationMatrix() {
        return [...this.internalTrack.matrix];
    }
    async getColorSpace() {
        const decoderConfig = await this.getDecoderConfig();
        if (!decoderConfig) {
            return this.internalTrack.info.colorSpace;
        }
        return {
            primaries: decoderConfig.colorSpace?.primaries,
            transfer: decoderConfig.colorSpace?.transfer,
            matrix: decoderConfig.colorSpace?.matrix,
            fullRange: decoderConfig.colorSpace?.fullRange,
        };
    }
    async canBeTransparent() {
        return this.internalTrack.info.codec === 'prores' && (this.internalTrack.info.proresFormat === 'ap4h'
            || this.internalTrack.info.proresFormat === 'ap4x');
    }
    async getDecoderConfig() {
        if (!this.internalTrack.info.codec) {
            return null;
        }
        return this.decoderConfigPromise ??= (async () => {
            if (this.internalTrack.info.codec === 'avc' && !this.internalTrack.info.codecDescription) {
                const firstPacket = await this.getFirstPacket({});
                this.internalTrack.info.avcCodecInfo
                    = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractAvcDecoderConfigurationRecord */ .fH)(firstPacket.data);
            }
            else if (this.internalTrack.info.codec === 'hevc' && !this.internalTrack.info.codecDescription) {
                const firstPacket = await this.getFirstPacket({});
                this.internalTrack.info.hevcCodecInfo
                    = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractHevcDecoderConfigurationRecord */ .D5)(firstPacket.data);
            }
            else if (this.internalTrack.info.codec === 'vp9'
                && (!this.internalTrack.info.vp9CodecInfo
                    // The codec info extracted from vpcC may claim the color space is "undefined"
                    || !(0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .vp9CodecInfoHasColorInfo */ .$m)(this.internalTrack.info.vp9CodecInfo))) {
                const firstPacket = await this.getFirstPacket({});
                const packetInfo = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractVp9CodecInfoFromPacket */ .bs)(firstPacket.data);
                if (packetInfo) {
                    this.internalTrack.info.vp9CodecInfo = {
                        ...(this.internalTrack.info.vp9CodecInfo ?? packetInfo),
                        videoFullRangeFlag: packetInfo.videoFullRangeFlag,
                        colourPrimaries: packetInfo.colourPrimaries,
                        transferCharacteristics: packetInfo.transferCharacteristics,
                        matrixCoefficients: packetInfo.matrixCoefficients,
                    };
                }
            }
            else if (this.internalTrack.info.codec === 'av1'
                && (!this.internalTrack.info.av1CodecInfo
                    // The codec info extracted from av1C may not contain color space information
                    || !(0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .av1CodecInfoHasColorInfo */ .et)(this.internalTrack.info.av1CodecInfo))) {
                const firstPacket = await this.getFirstPacket({});
                const packetInfo = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractAv1CodecInfoFromPacket */ .UU)(firstPacket.data);
                if (packetInfo) {
                    this.internalTrack.info.av1CodecInfo = packetInfo;
                }
            }
            else if (this.internalTrack.info.codec === 'prores' && !this.internalTrack.info.proresCodecInfo) {
                const firstPacket = await this.getFirstPacket({});
                this.internalTrack.info.proresCodecInfo
                    = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractProresCodecInfoFromPacket */ .RU)(firstPacket.data);
            }
            if (!(0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .colorSpaceIsComplete */ .HV)(this.internalTrack.info.colorSpace)) {
                const colorSpace = (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractColorSpace */ .LD)(this.internalTrack.info);
                // Fill the missing values
                this.internalTrack.info.colorSpace.primaries ??= colorSpace.primaries;
                this.internalTrack.info.colorSpace.transfer ??= colorSpace.transfer;
                this.internalTrack.info.colorSpace.matrix ??= colorSpace.matrix;
                this.internalTrack.info.colorSpace.fullRange ??= colorSpace.fullRange;
            }
            const config = {
                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractVideoCodecString */ .QP)(this.internalTrack.info),
                codedWidth: this.internalTrack.info.width,
                codedHeight: this.internalTrack.info.height,
                description: this.internalTrack.info.codecDescription ?? undefined,
                colorSpace: this.internalTrack.info.colorSpace,
            };
            if (this.internalTrack.info.width !== this.internalTrack.info.squarePixelWidth
                || this.internalTrack.info.height !== this.internalTrack.info.squarePixelHeight) {
                config.displayAspectWidth = this.internalTrack.info.squarePixelWidth;
                config.displayAspectHeight = this.internalTrack.info.squarePixelHeight;
            }
            return config;
        })();
    }
}
class IsobmffAudioTrackBacking extends IsobmffTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
        this.decoderConfigPromise = null;
    }
    getType() {
        return 'audio';
    }
    getCodec() {
        return this.internalTrack.info.codec;
    }
    getNumberOfChannels() {
        return this.internalTrack.info.numberOfChannels;
    }
    getSampleRate() {
        return this.internalTrack.info.sampleRate;
    }
    async getDecoderConfig() {
        if (!this.internalTrack.info.codec) {
            return null;
        }
        return this.decoderConfigPromise ??= (async () => {
            if (this.internalTrack.info.codec === 'dts' && !this.internalTrack.info.dtsFormat) {
                // Gotta check the packet to determine the DTS variant
                const firstPacket = await this.getFirstPacket({});
                this.internalTrack.info.dtsFormat = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_2__/* .extractDtsFourCcFromPacket */ .n$)(firstPacket.data);
            }
            return {
                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractAudioCodecString */ .X0)(this.internalTrack.info),
                numberOfChannels: this.internalTrack.info.numberOfChannels,
                sampleRate: this.internalTrack.info.sampleRate,
                description: this.internalTrack.info.codecDescription ?? undefined,
            };
        })();
    }
}
const getSampleIndexForTimestamp = (sampleTable, timescaleUnits) => {
    if (sampleTable.sortedCompositionTimeOffsets) {
        return performPresentationTimeLookup(sampleTable, timescaleUnits, false);
    }
    else {
        const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleTimingEntries, timescaleUnits, x => x.startDecodeTimestamp);
        if (index === -1) {
            return -1;
        }
        const entry = sampleTable.sampleTimingEntries[index];
        if (entry.delta === 0) {
            return entry.startIndex + entry.count - 1; // All samples share the same timestamp
        }
        return entry.startIndex
            + Math.min(Math.floor((timescaleUnits - entry.startDecodeTimestamp) / entry.delta), entry.count - 1);
    }
};
const getKeyframeSampleIndexForTimestamp = (sampleTable, timescaleUnits) => {
    if (!sampleTable.keySampleIndices) {
        // Every sample is a keyframe
        return getSampleIndexForTimestamp(sampleTable, timescaleUnits);
    }
    if (sampleTable.sortedCompositionTimeOffsets) {
        return performPresentationTimeLookup(sampleTable, timescaleUnits, true);
    }
    else {
        const sampleIndex = getSampleIndexForTimestamp(sampleTable, timescaleUnits);
        const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.keySampleIndices, sampleIndex, x => x);
        return sampleTable.keySampleIndices[index] ?? -1;
    }
};
const getSampleInfo = (sampleTable, sampleIndex) => {
    if (sampleIndex >= sampleTable.sampleCount) {
        return null;
    }
    const timingEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleTimingEntries, sampleIndex, x => x.startIndex);
    const timingEntry = sampleTable.sampleTimingEntries[timingEntryIndex];
    const decodeTimestamp = timingEntry.startDecodeTimestamp
        + (sampleIndex - timingEntry.startIndex) * timingEntry.delta;
    let presentationTimestamp = decodeTimestamp;
    const offsetEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleCompositionTimeOffsets, sampleIndex, x => x.startIndex);
    const offsetEntry = sampleTable.sampleCompositionTimeOffsets[offsetEntryIndex];
    if (offsetEntry && sampleIndex - offsetEntry.startIndex < offsetEntry.count) {
        presentationTimestamp += offsetEntry.offset;
    }
    const sampleSize = sampleTable.sampleSizes[Math.min(sampleIndex, sampleTable.sampleSizes.length - 1)];
    const chunkEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleToChunk, sampleIndex, x => x.startSampleIndex);
    const chunkEntry = sampleTable.sampleToChunk[chunkEntryIndex];
    const chunkIndex = chunkEntry.startChunkIndex
        + Math.floor((sampleIndex - chunkEntry.startSampleIndex) / chunkEntry.samplesPerChunk);
    const chunkOffset = sampleTable.chunkOffsets[chunkIndex];
    const startSampleIndexOfChunk = chunkEntry.startSampleIndex
        + (chunkIndex - chunkEntry.startChunkIndex) * chunkEntry.samplesPerChunk;
    let sampleOffset = chunkOffset;
    if (sampleTable.sampleSizes.length === 1) {
        sampleOffset += sampleSize * (sampleIndex - startSampleIndexOfChunk);
    }
    else {
        sampleOffset += sampleTable.cumulativeSampleSizes[sampleIndex]
            - sampleTable.cumulativeSampleSizes[startSampleIndexOfChunk];
    }
    let duration = timingEntry.delta;
    if (sampleTable.sortedCompositionTimeOffsets) {
        // In order to accurately compute the duration, we need to take the duration to the next sample in presentation
        // order, not in decode order
        const nextPresentationTimestamp = getNextPresentationTimestamp(sampleTable, sampleIndex, presentationTimestamp);
        if (nextPresentationTimestamp !== null) {
            duration = nextPresentationTimestamp - presentationTimestamp;
        }
    }
    return {
        presentationTimestamp,
        duration,
        sampleOffset,
        sampleSize,
        chunkOffset,
        isKeyFrame: sampleTable.keySampleIndices
            ? (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchExact */ .pl)(sampleTable.keySampleIndices, sampleIndex, x => x) !== -1
            : true,
    };
};
const performPresentationTimeLookup = (sampleTable, timestamp, keyFramesOnly) => {
    const entries = sampleTable.sortedCompositionTimeOffsets;
    let bestSampleIndex = -1;
    let bestTimestamp = -Infinity;
    // Walk back until no entry can beat the best sample found so far anymore
    const startIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(entries, timestamp, x => x.startTimestamp);
    for (let i = startIndex; i >= 0; i--) {
        const entry = entries[i];
        if (entry.maxLastTimestamp < bestTimestamp) {
            break;
        }
        let sampleIndex = entry.lastTimestamp <= timestamp
            ? entry.startIndex + entry.count - 1
            : findFirstSampleInEntry(sampleTable, entry, (_, otherTimestamp) => otherTimestamp > timestamp) - 1;
        if (keyFramesOnly) {
            const keySampleIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.keySampleIndices, sampleIndex, x => x);
            sampleIndex = sampleTable.keySampleIndices[keySampleIndex] ?? -1;
        }
        if (sampleIndex < entry.startIndex) {
            continue; // Nothing suitable in this entry
        }
        const presentationTimestamp = getDecodeTimestamp(sampleTable, sampleIndex) + entry.offset;
        if (presentationTimestamp > bestTimestamp
            || (presentationTimestamp === bestTimestamp && sampleIndex > bestSampleIndex)) {
            bestSampleIndex = sampleIndex;
            bestTimestamp = presentationTimestamp;
        }
    }
    return bestSampleIndex;
};
const getNextPresentationTimestamp = (sampleTable, sampleIndex, presentationTimestamp) => {
    const entries = sampleTable.sortedCompositionTimeOffsets;
    const lastStartedEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(entries, presentationTimestamp, x => x.startTimestamp);
    // No entry starting later can beat the first one of them
    let nextTimestamp = entries[lastStartedEntryIndex + 1]?.startTimestamp ?? null;
    // Walk back until no entry can beat the best sample found so far anymore
    for (let i = lastStartedEntryIndex; i >= 0; i--) {
        const entry = entries[i];
        if (entry.maxLastTimestamp < presentationTimestamp) {
            break;
        }
        const nextSampleIndex = findFirstSampleInEntry(sampleTable, entry, (otherSampleIndex, otherTimestamp) => otherTimestamp > presentationTimestamp
            || (otherTimestamp === presentationTimestamp && otherSampleIndex > sampleIndex));
        if (nextSampleIndex === entry.startIndex + entry.count) {
            continue; // Nothing after the sample in this entry
        }
        const timestamp = getDecodeTimestamp(sampleTable, nextSampleIndex) + entry.offset;
        if (nextTimestamp === null || timestamp < nextTimestamp) {
            nextTimestamp = timestamp;
        }
    }
    return nextTimestamp;
};
const findFirstSampleInEntry = (sampleTable, entry, predicate) => {
    // The samples of an entry are in presentation order, so this binary searches for the first one satisfying the
    // predicate
    let low = entry.startIndex;
    let high = entry.startIndex + entry.count;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (predicate(mid, getDecodeTimestamp(sampleTable, mid) + entry.offset)) {
            high = mid;
        }
        else {
            low = mid + 1;
        }
    }
    return low;
};
const getDecodeTimestamp = (sampleTable, sampleIndex) => {
    const timingEntryIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.sampleTimingEntries, sampleIndex, x => x.startIndex);
    const timingEntry = sampleTable.sampleTimingEntries[timingEntryIndex];
    return timingEntry.startDecodeTimestamp + (sampleIndex - timingEntry.startIndex) * timingEntry.delta;
};
const getNextKeyframeIndexForSample = (sampleTable, sampleIndex) => {
    if (!sampleTable.keySampleIndices) {
        return sampleIndex + 1;
    }
    const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(sampleTable.keySampleIndices, sampleIndex, x => x);
    return sampleTable.keySampleIndices[index + 1] ?? -1;
};
const offsetFragmentTrackDataByTimestamp = (trackData, timestamp) => {
    trackData.startTimestamp += timestamp;
    trackData.endTimestamp += timestamp;
    trackData.endDecodeTimestamp += timestamp;
    for (const sample of trackData.samples) {
        sample.presentationTimestamp += timestamp;
    }
    for (const entry of trackData.presentationTimestamps) {
        entry.presentationTimestamp += timestamp;
    }
};
const readMatrix = (slice) => {
    return [
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_2_30 */ .IS)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_2_30 */ .IS)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_16_16 */ .vX)(slice),
        (0,_isobmff_reader_js__WEBPACK_IMPORTED_MODULE_7__/* .readFixed_2_30 */ .IS)(slice),
    ];
};
const applySpsPixelAspectRatio = (track, pixelAspectRatio) => {
    const info = track.info;
    if (info.type !== 'video') {
        return;
    }
    const { num, den } = pixelAspectRatio;
    if (!(num > 0 && den > 0) || num === den) {
        return;
    }
    if (num > den) {
        info.squarePixelWidth = Math.round(info.width * num / den);
        info.squarePixelHeight = info.height;
    }
    else {
        info.squarePixelWidth = info.width;
        info.squarePixelHeight = Math.round(info.height * den / num);
    }
};
const capEntryCounts = (entries, sampleCount) => {
    while (entries.length > 0 && (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(entries).startIndex >= sampleCount) {
        entries.pop();
    }
    const lastEntry = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(entries);
    if (lastEntry) {
        lastEntry.count = Math.min(lastEntry.count, sampleCount - lastEntry.startIndex);
    }
};
const getOrCreateEncryptionAuxInfo = (track, fragmentTrackState) => {
    if (fragmentTrackState) {
        return fragmentTrackState.encryptionAuxInfo ??= {
            defaultSampleInfoSize: 0,
            sampleSizes: null,
            sampleCount: 0,
            offset: null,
            resolved: null,
        };
    }
    else {
        return track.encryptionAuxInfo ??= {
            defaultSampleInfoSize: 0,
            sampleSizes: null,
            sampleCount: 0,
            offset: null,
            resolved: null,
        };
    }
};
const resolveEncryptionAuxInfo = async (reader, encryptionInfo, aux) => {
    if (aux.resolved) {
        return aux.resolved;
    }
    if (aux.offset === null || aux.sampleCount === 0) {
        throw new Error('Incomplete saiz/saio info; cannot resolve encryption data.');
    }
    let totalSize = 0;
    if (aux.defaultSampleInfoSize > 0) {
        totalSize = aux.defaultSampleInfoSize * aux.sampleCount;
    }
    else {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(aux.sampleSizes);
        for (let i = 0; i < aux.sampleCount; i++) {
            totalSize += aux.sampleSizes[i];
        }
    }
    let slice = reader.requestSlice(aux.offset, totalSize);
    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
        slice = await slice;
    if (!slice) {
        throw new Error('Failed to read auxiliary encryption info.');
    }
    const ivSize = encryptionInfo.defaultPerSampleIvSize;
    if (ivSize === null) {
        throw new Error('Invalid file: encrypted track is missing its tenc box.');
    }
    // Each aux entry has the same byte layout as a senc entry: IV (of size ivSize, or the constant IV from tenc
    // when ivSize is 0), then optionally subsample count + [clearLen, protectedLen] pairs. Subsamples are present
    // iff the entry is larger than the IV.
    const entries = [];
    for (let i = 0; i < aux.sampleCount; i++) {
        const entrySize = aux.defaultSampleInfoSize > 0
            ? aux.defaultSampleInfoSize
            : aux.sampleSizes[i];
        const iv = new Uint8Array(16);
        if (ivSize > 0) {
            iv.set((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, ivSize), 0);
        }
        else if (encryptionInfo.defaultConstantIv) {
            iv.set(encryptionInfo.defaultConstantIv, 0);
        }
        else {
            throw new Error('Invalid file: encrypted sample has no IV.');
        }
        let subsamples = null;
        if (entrySize > ivSize) {
            const subsampleCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
            subsamples = [];
            for (let j = 0; j < subsampleCount; j++) {
                const clearLen = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(slice);
                const protectedLen = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
                subsamples.push({ clearLen, protectedLen });
            }
        }
        entries.push({ iv, subsamples });
    }
    aux.resolved = entries;
    return entries;
};
const getDefaultSampleEncryption = (encryptionInfo) => {
    if (!encryptionInfo.defaultConstantIv) {
        return null;
    }
    return {
        iv: encryptionInfo.defaultConstantIv,
        subsamples: null,
    };
};
const decryptSample = async (track, sampleEncryption, data, fragment) => {
    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(track.encryptionInfo);
    const encryptionInfo = track.encryptionInfo;
    if (encryptionInfo.defaultKid === null) {
        throw new Error('Invalid file: encrypted track is missing its tenc box.');
    }
    const keyId = encryptionInfo.defaultKid;
    let keyBytes;
    const cacheEntry = track.demuxer.decryptionKeyCache.get(keyId);
    if (cacheEntry) {
        keyBytes = await cacheEntry;
    }
    else {
        if (!track.demuxer.input._formatOptions.isobmff?.resolveKeyId) {
            throw new Error('Encrypted media samples encountered. To decrypt them, please provide a callback for'
                + ' InputOptions.formatOptions.isobmff.resolveKeyId.');
        }
        const promise = (async () => {
            let psshBoxes = track.demuxer.psshBoxes;
            if (fragment) {
                psshBoxes = [
                    ...psshBoxes,
                    ...fragment.psshBoxes,
                ].filter(x => x.keyIds === null || x.keyIds.includes(keyId));
                // Filter out duplicates
                for (let i = 0; i < psshBoxes.length - 1; i++) {
                    for (let j = i + 1; j < psshBoxes.length; j++) {
                        if ((0,_isobmff_misc_js__WEBPACK_IMPORTED_MODULE_6__/* .psshBoxesAreEqual */ .MG)(psshBoxes[i], psshBoxes[j])) {
                            psshBoxes.splice(j, 1);
                            j--;
                        }
                    }
                }
            }
            const keyResult = await track.demuxer.input._formatOptions.isobmff.resolveKeyId({ keyId, psshBoxes });
            if (!((typeof keyResult === 'string' && keyResult.length === 32 && _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .HEX_STRING_REGEX */ .Sn.test(keyResult))
                || (keyResult instanceof Uint8Array && keyResult.byteLength === 16))) {
                throw new TypeError('resolveKeyId must return a 32-character hex string or a 16-byte Uint8Array containing the'
                    + ' decryption key.');
            }
            return keyResult instanceof Uint8Array
                ? keyResult
                : (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .hexStringToBytes */ .ZY)(keyResult);
        })();
        track.demuxer.decryptionKeyCache.set(keyId, promise);
        keyBytes = await promise;
    }
    if (encryptionInfo.scheme === 'cenc' || encryptionInfo.scheme === 'cens') {
        return decryptCtr(keyBytes, encryptionInfo, sampleEncryption, data);
    }
    else {
        return decryptCbcs(keyBytes, encryptionInfo, sampleEncryption, data);
    }
};
const decryptCtr = async (key, encryptionInfo, sampleEncryption, data) => {
    const counter = new Uint8Array(16);
    counter.set(sampleEncryption.iv, 0);
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CTR' }, false, ['decrypt']);
    const cryptApply = async (input) => {
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 64 }, cryptoKey, input);
        return new Uint8Array(plaintext);
    };
    if (!sampleEncryption.subsamples) {
        // Whole sample is protected, no pattern
        return cryptApply(data);
    }
    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(encryptionInfo.defaultCryptByteBlock !== null && encryptionInfo.defaultSkipByteBlock !== null);
    const cryptRanges = collectCryptRanges(sampleEncryption.subsamples, encryptionInfo.defaultCryptByteBlock, encryptionInfo.defaultSkipByteBlock, data.length);
    // Concatenate all crypt ranges into a single buffer so the continuous CTR counter behavior is preserved
    let totalCryptLen = 0;
    for (const range of cryptRanges) {
        for (const seg of range.perSubsample) {
            totalCryptLen += seg.length;
        }
    }
    const cryptBuffer = new Uint8Array(totalCryptLen);
    let writePos = 0;
    for (const range of cryptRanges) {
        for (const seg of range.perSubsample) {
            cryptBuffer.set(data.subarray(seg.offset, seg.offset + seg.length), writePos);
            writePos += seg.length;
        }
    }
    const plain = await cryptApply(cryptBuffer);
    // Now let's build the output
    const output = new Uint8Array(data);
    let readPos = 0;
    for (const range of cryptRanges) {
        for (const seg of range.perSubsample) {
            output.set(plain.subarray(readPos, readPos + seg.length), seg.offset);
            readPos += seg.length;
        }
    }
    return output;
};
const decryptCbcs = (key, encryptionInfo, sampleEncryption, data) => {
    const ctx = new _aes_js__WEBPACK_IMPORTED_MODULE_12__/* .Aes128CbcContext */ .UP();
    ctx.init({ key, iv: sampleEncryption.iv });
    const cryptByteBlock = encryptionInfo.defaultCryptByteBlock;
    const skipByteBlock = encryptionInfo.defaultSkipByteBlock;
    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(cryptByteBlock !== null && skipByteBlock !== null);
    if (!sampleEncryption.subsamples) {
        // Whole-sample encryption: straightforward CBC over floor(size / 16) blocks, any trailing bytes stay clear
        const output = new Uint8Array(data);
        const numBlocks = Math.floor(data.length / 16);
        for (let b = 0; b < numBlocks; b++) {
            const off = b * 16;
            ctx.in.set(data.subarray(off, off + 16));
            ctx.decrypt();
            output.set(ctx.out, off);
        }
        return output;
    }
    if (cryptByteBlock === 0 && skipByteBlock === 0) {
        throw new Error('cbcs with subsamples requires pattern encryption.');
    }
    const output = new Uint8Array(data);
    // Pattern decryption: IV is reset at the start of each subsample. Within a subsample, the CBC chain continues
    // across skipped blocks (the IV after a crypt group carries over to the next crypt group's first block).
    const cryptRanges = collectCryptRanges(sampleEncryption.subsamples, cryptByteBlock, skipByteBlock, data.length);
    const ivView = new DataView(sampleEncryption.iv.buffer, sampleEncryption.iv.byteOffset, 16);
    for (const range of cryptRanges) {
        // Reset IV per subsample
        ctx.iv[0] = ivView.getUint32(0, false);
        ctx.iv[1] = ivView.getUint32(4, false);
        ctx.iv[2] = ivView.getUint32(8, false);
        ctx.iv[3] = ivView.getUint32(12, false);
        for (const seg of range.perSubsample) {
            // Decrypt length / 16 blocks at this offset
            const numBlocks = seg.length / 16;
            for (let b = 0; b < numBlocks; b++) {
                const offset = seg.offset + b * 16;
                ctx.in.set(data.subarray(offset, offset + 16));
                ctx.decrypt();
                output.set(ctx.out, offset);
            }
        }
    }
    return output;
};
const collectCryptRanges = (subsamples, cryptByteBlock, skipByteBlock, dataLength) => {
    const ranges = [];
    const hasPattern = cryptByteBlock !== 0 || skipByteBlock !== 0;
    let cursor = 0;
    for (const subsample of subsamples) {
        if (cursor + subsample.clearLen + subsample.protectedLen > dataLength) {
            throw new Error('Invalid encryption info: subsamples exceed the sample size.');
        }
        cursor += subsample.clearLen;
        const perSubsample = [];
        if (!hasPattern) {
            if (subsample.protectedLen > 0) {
                perSubsample.push({ offset: cursor, length: subsample.protectedLen });
            }
            cursor += subsample.protectedLen;
        }
        else {
            let remaining = subsample.protectedLen;
            let pos = cursor;
            while (remaining > 0) {
                if (remaining < 16 * cryptByteBlock) {
                    break; // Partial final crypt group stays clear
                }
                const cryptBytes = 16 * cryptByteBlock;
                perSubsample.push({ offset: pos, length: cryptBytes });
                pos += cryptBytes;
                remaining -= cryptBytes;
                const skipBytes = Math.min(16 * skipByteBlock, remaining);
                pos += skipBytes;
                remaining -= skipBytes;
            }
            cursor += subsample.protectedLen;
        }
        ranges.push({ perSubsample });
    }
    return ranges;
};


/***/ },

/***/ 64
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   MG: () => (/* binding */ psshBoxesAreEqual),
/* harmony export */   Xh: () => (/* binding */ buildIsobmffMimeType),
/* harmony export */   dp: () => (/* binding */ TIMESTAMP_OFFSET),
/* harmony export */   j1: () => (/* binding */ parsePsshBoxContents)
/* harmony export */ });
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2106);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

const TIMESTAMP_OFFSET = 2_082_844_800; // Seconds between Jan 1 1904 and Jan 1 1970
const buildIsobmffMimeType = (info) => {
    const base = info.hasVideo
        ? 'video/'
        : info.hasAudio
            ? 'audio/'
            : 'application/';
    let string = base + (info.isQuickTime ? 'quicktime' : 'mp4');
    if (info.codecStrings.length > 0) {
        const uniqueCodecMimeTypes = [...new Set(info.codecStrings)];
        string += `; codecs="${uniqueCodecMimeTypes.join(', ')}"`;
    }
    return string;
};
const parsePsshBoxContents = (contents) => {
    if (contents.length < 24) {
        throw new Error('Invalid pssh box: too small.');
    }
    const view = (0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .toDataView */ .Zc)(contents);
    let pos = 0;
    const version = view.getUint8(pos);
    pos += 1;
    pos += 3; // Flags
    const systemId = (0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .bytesToHexString */ .Br)(contents.subarray(pos, pos + 16));
    pos += 16;
    let keyIds = null;
    if (version > 0) {
        const kidCount = view.getUint32(pos);
        pos += 4;
        if (pos + 16 * kidCount + 4 > contents.length) {
            throw new Error('Invalid pssh box: key ID count exceeds box size.');
        }
        if (kidCount > 0) {
            keyIds = [];
            for (let i = 0; i < kidCount; i++) {
                keyIds.push((0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .bytesToHexString */ .Br)(contents.subarray(pos, pos + 16)));
                pos += 16;
            }
        }
    }
    const dataSize = view.getUint32(pos);
    pos += 4;
    return {
        systemId,
        keyIds,
        data: contents.slice(pos, pos + dataSize),
    };
};
const psshBoxesAreEqual = (a, b) => {
    if (a.systemId !== b.systemId || !(0,_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .uint8ArraysAreEqual */ .ju)(a.data, b.data)) {
        return false;
    }
    const aKeyIds = a.keyIds;
    const bKeyIds = b.keyIds;
    if (!aKeyIds || !bKeyIds) {
        return aKeyIds === bKeyIds;
    }
    return aKeyIds.length === bKeyIds.length && aKeyIds.every((keyId, i) => keyId === bKeyIds[i]);
};


/***/ },

/***/ 5839
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   $L: () => (/* binding */ readMetadataStringShort),
/* harmony export */   Cp: () => (/* binding */ readDataBox),
/* harmony export */   IS: () => (/* binding */ readFixed_2_30),
/* harmony export */   Vl: () => (/* binding */ readBoxHeader),
/* harmony export */   Xk: () => (/* binding */ MAX_BOX_HEADER_SIZE),
/* harmony export */   ZM: () => (/* binding */ MIN_BOX_HEADER_SIZE),
/* harmony export */   m: () => (/* binding */ readEsDescriptor),
/* harmony export */   vX: () => (/* binding */ readFixed_16_16)
/* harmony export */ });
/* unused harmony export readIsomVariableInteger */
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */



const MIN_BOX_HEADER_SIZE = 8;
const MAX_BOX_HEADER_SIZE = 16;
const readBoxHeader = (slice) => {
    let totalSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU32Be */ .cN)(slice);
    const name = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readAscii */ .IT)(slice, 4);
    let headerSize = 8;
    const hasLargeSize = totalSize === 1;
    if (hasLargeSize) {
        totalSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU64Be */ .th)(slice);
        headerSize = 16;
    }
    const contentSize = totalSize - headerSize;
    if (contentSize < 0) {
        return null; // Hardly a box is it
    }
    return { name, totalSize, headerSize, contentSize };
};
const readFixed_16_16 = (slice) => {
    return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readI32Be */ .Ar)(slice) / 0x10000;
};
const readFixed_2_30 = (slice) => {
    return (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readI32Be */ .Ar)(slice) / 0x40000000;
};
const readIsomVariableInteger = (slice) => {
    let result = 0;
    for (let i = 0; i < 4; i++) {
        result <<= 7;
        const nextByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
        result |= nextByte & 0x7f;
        if ((nextByte & 0x80) === 0) {
            break;
        }
    }
    return result;
};
const readEsDescriptor = (slice) => {
    const tag = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
    if (tag !== 0x03) {
        throw new Error('Invalid esds: expected ES_Descriptor.');
    }
    readIsomVariableInteger(slice); // Length
    slice.skip(2); // ES ID
    const mixed = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
    const streamDependenceFlag = (mixed & 0x80) !== 0;
    const urlFlag = (mixed & 0x40) !== 0;
    const ocrStreamFlag = (mixed & 0x20) !== 0;
    if (streamDependenceFlag) {
        slice.skip(2);
    }
    if (urlFlag) {
        const urlLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
        slice.skip(urlLength);
    }
    if (ocrStreamFlag) {
        slice.skip(2);
    }
    const decoderConfigTag = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
    if (decoderConfigTag !== 0x04) {
        throw new Error('Invalid esds: expected DecoderConfigDescriptor.');
    }
    const decoderConfigDescriptorLength = readIsomVariableInteger(slice); // Length
    const payloadStart = slice.filePos;
    const objectTypeIndication = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
    slice.skip(1 + 3 + 4 + 4);
    let decoderSpecificInfo = null;
    if (decoderConfigDescriptorLength > slice.filePos - payloadStart) {
        // There's a DecoderSpecificInfo at the end, let's read it
        const decoderSpecificInfoTag = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU8 */ .eo)(slice);
        if (decoderSpecificInfoTag !== 0x05) {
            throw new Error('Invalid esds: expected DecoderSpecificInfo.');
        }
        const decoderSpecificInfoLength = readIsomVariableInteger(slice);
        decoderSpecificInfo = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readBytes */ .io)(slice, decoderSpecificInfoLength);
    }
    return {
        objectTypeIndication,
        decoderSpecificInfo,
    };
};
const readMetadataStringShort = (slice) => {
    let stringLength = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU16Be */ .mH)(slice);
    slice.skip(2); // Language
    stringLength = Math.min(stringLength, slice.remainingLength);
    return _misc_js__WEBPACK_IMPORTED_MODULE_1__/* .textDecoder */ .su.decode((0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readBytes */ .io)(slice, stringLength));
};
const readDataBox = (slice) => {
    const header = readBoxHeader(slice);
    if (!header || header.name !== 'data') {
        return null;
    }
    if (header.contentSize < 8 || slice.remainingLength < 8) {
        // Box is too small
        return null;
    }
    const typeIndicator = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readU32Be */ .cN)(slice);
    slice.skip(4); // Locale indicator
    const data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_2__/* .readBytes */ .io)(slice, header.contentSize - 8);
    switch (typeIndicator) {
        case 1: return _misc_js__WEBPACK_IMPORTED_MODULE_1__/* .textDecoder */ .su.decode(data); // UTF-8
        case 2: return new _misc_js__WEBPACK_IMPORTED_MODULE_1__/* .TextDecoder */ .Ay('utf-16be').decode(data); // UTF-16-BE
        case 13: return new _metadata_js__WEBPACK_IMPORTED_MODULE_0__/* .RichImageData */ .sF(data, 'image/jpeg');
        case 14: return new _metadata_js__WEBPACK_IMPORTED_MODULE_0__/* .RichImageData */ .sF(data, 'image/png');
        case 27: return new _metadata_js__WEBPACK_IMPORTED_MODULE_0__/* .RichImageData */ .sF(data, 'image/bmp');
        default: return data;
    }
};


/***/ },

/***/ 2641
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   y: () => (/* binding */ Logging)
/* harmony export */ });
/* unused harmony export LogLevel */
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2106);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Controls how much information Mediabunny prints to the console. Higher levels include all lower levels.
 *
 * @group Logging
 * @public
 */
var LogLevel;
(function (LogLevel) {
    /** Nothing is printed to the console. */
    LogLevel[LogLevel["Silent"] = 0] = "Silent";
    /** Only errors are printed. */
    LogLevel[LogLevel["Errors"] = 1] = "Errors";
    /** Errors and warnings are printed. */
    LogLevel[LogLevel["Warnings"] = 2] = "Warnings";
    /** Errors, warnings, and informational messages are printed. */
    LogLevel[LogLevel["Info"] = 3] = "Info";
})(LogLevel || (LogLevel = {}));
/**
 * Mediabunny's central logging singleton. Use {@link Logging.level} to control how much is printed to the console,
 * and subscribe to log events using {@link Logging.on}.
 *
 * Having manual control over logging is useful for command-line applications where you want full say over the output.
 *
 * @group Logging
 * @public
 */
class Logging {
    constructor() { }
    /** The current log level. Defaults to {@link LogLevel.Info}. */
    static get level() {
        return Logging._level;
    }
    static set level(value) {
        if (value !== LogLevel.Silent
            && value !== LogLevel.Errors
            && value !== LogLevel.Warnings
            && value !== LogLevel.Info) {
            throw new TypeError('Invalid log level. Use one of the values of the LogLevel enum.');
        }
        Logging._level = value;
    }
    /** @internal */
    static get _emitter() {
        // Created lazily to avoid touching the EventEmitter binding at module-eval time
        return Logging._emitterInstance ??= new _misc_js__WEBPACK_IMPORTED_MODULE_0__/* .EventEmitter */ .bk();
    }
    /** Registers a listener for a log event. Returns a function that, when called, removes the listener again. */
    static on(event, listener, options) {
        return Logging._emitter.on(event, listener, options);
    }
    /** @internal */
    static _error(...args) {
        Logging._emitter._emit('error', args);
        if (Logging._level >= LogLevel.Errors) {
            console.error(...args);
        }
    }
    /** @internal */
    static _warn(...args) {
        Logging._emitter._emit('warn', args);
        if (Logging._level >= LogLevel.Warnings) {
            console.warn(...args);
        }
    }
    /** @internal */
    static _info(...args) {
        Logging._emitter._emit('info', args);
        if (Logging._level >= LogLevel.Info) {
            console.info(...args);
        }
    }
}
/** @internal */
Logging._level = LogLevel.Info;
/** @internal */
Logging._emitterInstance = null;


/***/ },

/***/ 7808
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   N: () => (/* binding */ MatroskaDemuxer)
/* harmony export */ });
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9695);
/* harmony import */ var _codec_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4998);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(4020);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(2641);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(5098);
/* harmony import */ var _ebml_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(6505);
/* harmony import */ var _matroska_misc_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(1614);
/* harmony import */ var _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_9__ = __webpack_require__(6713);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_10__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */











var BlockLacing;
(function (BlockLacing) {
    BlockLacing[BlockLacing["None"] = 0] = "None";
    BlockLacing[BlockLacing["Xiph"] = 1] = "Xiph";
    BlockLacing[BlockLacing["FixedSize"] = 2] = "FixedSize";
    BlockLacing[BlockLacing["Ebml"] = 3] = "Ebml";
})(BlockLacing || (BlockLacing = {}));
var ContentEncodingScope;
(function (ContentEncodingScope) {
    ContentEncodingScope[ContentEncodingScope["Block"] = 1] = "Block";
    ContentEncodingScope[ContentEncodingScope["Private"] = 2] = "Private";
    ContentEncodingScope[ContentEncodingScope["Next"] = 4] = "Next";
})(ContentEncodingScope || (ContentEncodingScope = {}));
var ContentCompAlgo;
(function (ContentCompAlgo) {
    ContentCompAlgo[ContentCompAlgo["Zlib"] = 0] = "Zlib";
    ContentCompAlgo[ContentCompAlgo["Bzlib"] = 1] = "Bzlib";
    ContentCompAlgo[ContentCompAlgo["lzo1x"] = 2] = "lzo1x";
    ContentCompAlgo[ContentCompAlgo["HeaderStripping"] = 3] = "HeaderStripping";
})(ContentCompAlgo || (ContentCompAlgo = {}));
const METADATA_ELEMENTS = [
    { id: _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekHead, flag: 'seekHeadSeen' },
    { id: _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Info, flag: 'infoSeen' },
    { id: _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tracks, flag: 'tracksSeen' },
    { id: _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cues, flag: 'cuesSeen' },
];
const MAX_RESYNC_LENGTH = 10 * 2 ** 20; // 10 MiB
const MAX_ELEMENT_NESTING_DEPTH = 64;
class MatroskaDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_2__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.readMetadataPromise = null;
        this.segments = [];
        this.currentSegment = null;
        this.currentTrack = null;
        this.currentCluster = null;
        this.currentBlock = null;
        this.currentBlockAdditional = null;
        this.currentCueTime = null;
        this.currentDecodingInstruction = null;
        this.currentProjection = null;
        this.currentTagTargetIsMovie = true;
        this.currentSimpleTagName = null;
        this.currentAttachedFile = null;
        this.isWebM = false;
        this.claimedSeekTargets = new Set();
        this.elementNestingDepth = 0;
        this.reader = input._reader;
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.segments.flatMap(segment => segment.tracks.map(track => track.trackBacking));
    }
    async getMimeType() {
        await this.readMetadata();
        const backings = await this.getTrackBackings();
        const codecStrings = await Promise.all(backings.map(x => x.getDecoderConfig().then(c => c?.codec ?? null)));
        return (0,_matroska_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .buildMatroskaMimeType */ .V)({
            isWebM: this.isWebM,
            hasVideo: this.segments.some(segment => segment.tracks.some(x => x.info?.type === 'video')),
            hasAudio: this.segments.some(segment => segment.tracks.some(x => x.info?.type === 'audio')),
            codecStrings: codecStrings.filter(Boolean),
        });
    }
    async getMetadataTags() {
        await this.readMetadata();
        // Load metadata tags from each segment lazily (only once)
        for (const segment of this.segments) {
            if (!segment.metadataTagsPromise) {
                if (this.reader.fileSize !== null) {
                    segment.metadataTagsPromise = this.loadSegmentMetadata(segment);
                }
                else {
                    // The seeking would be too crazy, let's not
                    segment.metadataTagsPromise = Promise.resolve();
                }
            }
            await segment.metadataTagsPromise;
        }
        // This is kinda handwavy, and how we handle multiple segments isn't suuuuper well-defined anyway; so we just
        // shallow-merge metadata tags from all (usually just one) segments.
        let metadataTags = {};
        for (const segment of this.segments) {
            metadataTags = { ...metadataTags, ...segment.metadataTags };
        }
        return metadataTags;
    }
    readMetadata() {
        return this.readMetadataPromise ??= (async () => {
            let currentPos = 0;
            // Loop over all top-level elements in the file
            while (true) {
                let slice = this.reader.requestSliceRange(currentPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    break;
                const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
                if (!header) {
                    break; // Zero padding at the end of the file triggers this, for example
                }
                const id = header.id;
                let size = header.size;
                const dataStartPos = slice.filePos;
                if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.EBML) {
                    (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                    let slice = this.reader.requestSlice(dataStartPos, size);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                        slice = await slice;
                    if (!slice)
                        break;
                    this.readContiguousElements(slice);
                }
                else if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Segment) { // Segment found!
                    await this.readSegment(dataStartPos, size);
                    if (size === undefined) {
                        // Segment sizes can be undefined (common in livestreamed files), so assume this is the last
                        // and only segment
                        break;
                    }
                    if (this.reader.fileSize === null) {
                        break; // Stop at the first segment
                    }
                }
                else if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cluster) {
                    if (this.reader.fileSize === null) {
                        break; // Shouldn't be reached anyway, since we stop at the first segment
                    }
                    // Clusters are not a top-level element in Matroska, but some files contain a Segment whose size
                    // doesn't contain any of the clusters that follow it. In the case, we apply the following logic: if
                    // we find a top-level cluster, attribute it to the previous segment.
                    if (size === undefined) {
                        // Just in case this is one of those weird sizeless clusters, let's do our best and still try to
                        // determine its size.
                        const nextElementPos = await (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .searchForNextElementId */ .IQ)(this.reader, dataStartPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_0_AND_1_EBML_IDS */ .K9, this.reader.fileSize);
                        size = nextElementPos.pos - dataStartPos;
                    }
                    const lastSegment = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .last */ ._g)(this.segments);
                    if (lastSegment) {
                        // Extend the previous segment's size
                        lastSegment.elementEndPos = dataStartPos + size;
                    }
                }
                (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                currentPos = dataStartPos + size;
            }
        })();
    }
    async readSegment(segmentDataStart, dataSize) {
        this.currentSegment = {
            seekHeadSeen: false,
            infoSeen: false,
            tracksSeen: false,
            cuesSeen: false,
            tagsSeen: false,
            attachmentsSeen: false,
            timestampScale: -1,
            timestampFactor: -1,
            duration: -1,
            seekEntries: [],
            tracks: [],
            idToTrack: new Map(),
            cuePoints: [],
            dataStartPos: segmentDataStart,
            elementEndPos: dataSize === undefined
                ? null // Assume it goes until the end of the file
                : segmentDataStart + dataSize,
            clusterSeekStartPos: segmentDataStart,
            lastReadCluster: null,
            clusterSummaries: new Map(),
            metadataTags: {},
            metadataTagsPromise: null,
        };
        this.segments.push(this.currentSegment);
        let currentPos = segmentDataStart;
        const visitedSeekHeadPositions = new Set();
        while (this.currentSegment.elementEndPos === null || currentPos < this.currentSegment.elementEndPos) {
            let slice = this.reader.requestSliceRange(currentPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice)
                break;
            const elementStartPos = currentPos;
            const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
            if (!header || (!_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_1_EBML_IDS */ .VE.includes(header.id) && header.id !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Void)) {
                // Potential junk. Let's try to resync (skipping the current position, which might hold a valid ID
                // followed by a broken size)
                const nextPos = await (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .resync */ .nE)(this.reader, elementStartPos + 1, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_1_EBML_IDS */ .VE, Math.min(this.currentSegment.elementEndPos ?? Infinity, elementStartPos + MAX_RESYNC_LENGTH));
                if (nextPos) {
                    currentPos = nextPos;
                    continue;
                }
                else {
                    break; // Resync failed
                }
            }
            const { id, size } = header;
            const dataStartPos = slice.filePos;
            const metadataElementIndex = METADATA_ELEMENTS.findIndex(x => x.id === id);
            if (metadataElementIndex !== -1) {
                const field = METADATA_ELEMENTS[metadataElementIndex].flag;
                this.currentSegment[field] = true;
                if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekHead) {
                    visitedSeekHeadPositions.add(elementStartPos - segmentDataStart);
                }
                (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                let slice = this.reader.requestSlice(dataStartPos, size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (slice) {
                    this.readContiguousElements(slice);
                }
            }
            else if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tags || id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Attachments) {
                // Metadata found at the beginning of the segment, great, let's parse it
                if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tags) {
                    this.currentSegment.tagsSeen = true;
                }
                else {
                    this.currentSegment.attachmentsSeen = true;
                }
                (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                let slice = this.reader.requestSlice(dataStartPos, size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (slice) {
                    this.readContiguousElements(slice);
                }
            }
            else if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cluster) {
                this.currentSegment.clusterSeekStartPos = elementStartPos;
                break; // Stop at the first cluster
            }
            if (size === undefined) {
                break;
            }
            else {
                currentPos = dataStartPos + size;
            }
        }
        if (this.reader.fileSize !== null) {
            // Seek heads can sometimes point to other seek heads, so follow them until there are no unvisited
            // ones left. Following a seek head appends its entries to the list we're iterating over.
            for (let i = 0; i < this.currentSegment.seekEntries.length; i++) {
                const seekEntry = this.currentSegment.seekEntries[i];
                if (seekEntry.id !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekHead || visitedSeekHeadPositions.has(seekEntry.segmentPosition)) {
                    continue;
                }
                visitedSeekHeadPositions.add(seekEntry.segmentPosition);
                if (!this.claimSeekTarget(segmentDataStart + seekEntry.segmentPosition)) {
                    continue;
                }
                let slice = this.reader.requestSliceRange(segmentDataStart + seekEntry.segmentPosition, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    continue;
                const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
                if (!header || header.id !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekHead)
                    continue;
                const { size } = header;
                (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                let dataSlice = this.reader.requestSlice(slice.filePos, size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(dataSlice))
                    dataSlice = await dataSlice;
                if (!dataSlice)
                    continue;
                this.readContiguousElements(dataSlice);
            }
        }
        // Sort the seek entries by file position so reading them exhibits a sequential pattern
        this.currentSegment.seekEntries.sort((a, b) => a.segmentPosition - b.segmentPosition);
        if (this.reader.fileSize !== null) {
            // Use the seek head to read missing metadata elements
            for (const seekEntry of this.currentSegment.seekEntries) {
                const target = METADATA_ELEMENTS.find(x => x.id === seekEntry.id);
                if (!target) {
                    continue;
                }
                if (this.currentSegment[target.flag])
                    continue;
                if (!this.claimSeekTarget(segmentDataStart + seekEntry.segmentPosition))
                    continue;
                let slice = this.reader.requestSliceRange(segmentDataStart + seekEntry.segmentPosition, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    continue;
                const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
                if (!header)
                    continue;
                const { id, size } = header;
                if (id !== target.id)
                    continue;
                (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
                this.currentSegment[target.flag] = true;
                let dataSlice = this.reader.requestSlice(slice.filePos, size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(dataSlice))
                    dataSlice = await dataSlice;
                if (!dataSlice)
                    continue;
                this.readContiguousElements(dataSlice);
            }
        }
        if (this.currentSegment.timestampScale === -1) {
            // TimestampScale element is missing. Technically an invalid file, but let's default to the typical value,
            // which is 1e6.
            this.currentSegment.timestampScale = 1e6;
            this.currentSegment.timestampFactor = 1e9 / 1e6;
        }
        // Compute default duration and codec delay for all tracks now that we have the timestamp factor
        for (const track of this.currentSegment.tracks) {
            if (track.defaultDurationNs !== null) {
                track.defaultDuration = (this.currentSegment.timestampFactor * track.defaultDurationNs) / 1e9;
            }
            track.codecDelay = Math.round((this.currentSegment.timestampFactor * track.codecDelayNs) / 1e9);
        }
        // Assign cue points to their respective tracks
        for (const cuePoint of this.currentSegment.cuePoints) {
            const track = this.currentSegment.idToTrack.get(cuePoint.trackId);
            if (track) {
                track.cuePoints.push(cuePoint);
            }
        }
        for (const track of this.currentSegment.tracks) {
            // Sort cue points by time and remove multiple cue points for the same time
            const cuePoints = track.cuePoints;
            cuePoints.sort((a, b) => a.time - b.time);
            let writeIndex = 0;
            for (const cuePoint of cuePoints) {
                if (writeIndex === 0 || cuePoint.time !== cuePoints[writeIndex - 1].time) {
                    cuePoints[writeIndex++] = cuePoint;
                }
            }
            cuePoints.length = writeIndex;
        }
        let trackWithMostCuePoints = null;
        let maxCuePointCount = -Infinity;
        for (const track of this.currentSegment.tracks) {
            if (track.cuePoints.length > maxCuePointCount) {
                maxCuePointCount = track.cuePoints.length;
                trackWithMostCuePoints = track;
            }
        }
        // For every track that has received 0 cue points (can happen, often only the video track receives cue points),
        // we still want to have better seeking. Therefore, let's give it the cue points of the track with the most cue
        // points, which should provide us with the most fine-grained seeking.
        for (const track of this.currentSegment.tracks) {
            if (track.cuePoints.length === 0) {
                track.cuePoints = trackWithMostCuePoints.cuePoints;
            }
        }
        this.currentSegment = null;
    }
    async readCluster(startPos, segment) {
        if (segment.lastReadCluster?.elementStartPos === startPos) {
            return segment.lastReadCluster;
        }
        let headerSlice = this.reader.requestSliceRange(startPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(headerSlice))
            headerSlice = await headerSlice;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(headerSlice);
        const elementStartPos = startPos;
        const elementHeader = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(headerSlice);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(elementHeader);
        const id = elementHeader.id;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cluster);
        let size = elementHeader.size;
        const dataStartPos = headerSlice.filePos;
        if (size === undefined) {
            // The cluster's size is undefined (can happen in livestreamed files). We'd still like to know the size of
            // it, so we have no other choice but to iterate over the EBML structure until we find an element at level
            // 0 or 1, indicating the end of the cluster (all elements inside the cluster are at level 2).
            const nextElementPos = await (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .searchForNextElementId */ .IQ)(this.reader, dataStartPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_0_AND_1_EBML_IDS */ .K9, segment.elementEndPos);
            size = nextElementPos.pos - dataStartPos;
        }
        // Load the entire cluster, or whatever's left of it in case the file got cut off
        let dataSlice = this.reader.requestSliceRange(dataStartPos, 0, size);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(dataSlice))
            dataSlice = await dataSlice;
        const cluster = {
            segment,
            elementStartPos,
            elementEndPos: dataStartPos + size,
            dataStartPos,
            timestamp: -1,
            trackData: new Map(),
        };
        if (dataSlice) {
            this.currentCluster = cluster;
            try {
                // Read the children of the cluster, stopping early at level 0 or 1 EBML elements. We do this because
                // some clusters have incorrect sizes that are too large
                const endPos = this.readContiguousElements(dataSlice, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_0_AND_1_EBML_IDS */ .K9);
                cluster.elementEndPos = endPos;
            }
            finally {
                this.currentCluster = null;
                this.currentBlock = null;
            }
        }
        for (const [, trackData] of cluster.trackData) {
            const track = trackData.track;
            // This must hold, as track datas only get created if a block for that track is encountered
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(trackData.blocks.length > 0);
            let hasLacedBlocks = false;
            for (let i = 0; i < trackData.blocks.length; i++) {
                const block = trackData.blocks[i];
                block.timestamp += cluster.timestamp;
                hasLacedBlocks ||= block.lacing !== BlockLacing.None;
            }
            trackData.presentationTimestamps = trackData.blocks
                .map((block, i) => ({ timestamp: block.timestamp, blockIndex: i }))
                .sort((a, b) => a.timestamp - b.timestamp);
            for (let i = 0; i < trackData.presentationTimestamps.length; i++) {
                const currentEntry = trackData.presentationTimestamps[i];
                const currentBlock = trackData.blocks[currentEntry.blockIndex];
                if (i < trackData.presentationTimestamps.length - 1) {
                    // Update block durations based on presentation order
                    const nextEntry = trackData.presentationTimestamps[i + 1];
                    currentBlock.duration = nextEntry.timestamp - currentBlock.timestamp;
                }
                else if (currentBlock.duration === 0) {
                    if (track.defaultDuration != null) {
                        if (currentBlock.lacing === BlockLacing.None) {
                            currentBlock.duration = Math.round(track.defaultDuration);
                        }
                        else {
                            // Handled by the lace resolution code
                        }
                    }
                }
            }
            if (hasLacedBlocks) {
                // Perform lace resolution. Here, we expand each laced block into multiple blocks where each contains
                // one frame of the lace. We do this after determining block timestamps so we can properly distribute
                // the block's duration across the laced frames.
                trackData.blocks = this.expandLacedBlocks(trackData.blocks, track);
                // Recompute since blocks have changed
                trackData.presentationTimestamps = trackData.blocks
                    .map((block, i) => ({ timestamp: block.timestamp, blockIndex: i }))
                    .sort((a, b) => a.timestamp - b.timestamp);
            }
            if (track.info?.type === 'audio' && track.info.codec) {
                // The container's key flags can't be trusted for audio: some files don't mark their packets as key
                // packets (I'm looking at you, Firefox, https://github.com/Vanilagy/mediabunny/issues/192), and laced
                // frames all inherit their block's flag. So the frames decide themselves (unless they still need to
                // be decoded).
                const hasDeltaPackets = _codec_js__WEBPACK_IMPORTED_MODULE_1__/* .AUDIO_CODECS_WITH_DELTA_PACKETS */ .rp.includes(track.info.codec);
                for (const block of trackData.blocks) {
                    if (block.decoded || !hasDeltaPackets) {
                        block.isKeyFrame = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .determineAudioPacketType */ .Qb)(track.info.codec, block.data) === 'key';
                    }
                }
            }
            const firstKeyEntry = trackData.presentationTimestamps
                .find(x => trackData.blocks[x.blockIndex].isKeyFrame);
            if (firstKeyEntry) {
                trackData.firstKeyFrameTimestamp = firstKeyEntry.timestamp;
            }
            const firstBlock = trackData.blocks[trackData.presentationTimestamps[0].blockIndex];
            const lastBlock = trackData.blocks[(0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .last */ ._g)(trackData.presentationTimestamps).blockIndex];
            trackData.startTimestamp = firstBlock.timestamp;
            trackData.endTimestamp = lastBlock.timestamp + lastBlock.duration;
            // Let's remember that a cluster with a given timestamp is here, speeding up future lookups if no cues exist
            const insertionIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .binarySearchLessOrEqual */ .eE)(track.clusterPositionCache, trackData.startTimestamp, x => x.startTimestamp);
            const previousEntry = track.clusterPositionCache[insertionIndex];
            const nextEntry = track.clusterPositionCache[insertionIndex + 1];
            // Only remember it if the timestamp order matches the cluster position order
            if ((!previousEntry || previousEntry.elementStartPos < elementStartPos)
                && (!nextEntry || nextEntry.elementStartPos > elementStartPos)) {
                track.clusterPositionCache.splice(insertionIndex + 1, 0, {
                    elementStartPos: cluster.elementStartPos,
                    startTimestamp: trackData.startTimestamp,
                    hasKeyFrame: trackData.firstKeyFrameTimestamp !== null,
                });
            }
        }
        segment.lastReadCluster = cluster;
        segment.clusterSummaries.set(startPos, {
            elementEndPos: cluster.elementEndPos,
            trackIds: new Set(cluster.trackData.keys()),
        });
        return cluster;
    }
    getTrackDataInCluster(cluster, trackNumber) {
        let trackData = cluster.trackData.get(trackNumber);
        if (!trackData) {
            const track = cluster.segment.idToTrack.get(trackNumber);
            if (!track) {
                return null;
            }
            trackData = {
                track,
                startTimestamp: 0,
                endTimestamp: 0,
                firstKeyFrameTimestamp: null,
                blocks: [],
                presentationTimestamps: [],
            };
            cluster.trackData.set(trackNumber, trackData);
        }
        return trackData;
    }
    expandLacedBlocks(blocks, track) {
        // https://www.matroska.org/technical/notes.html#block-lacing
        const expandedBlocks = [];
        for (const originalBlock of blocks) {
            if (originalBlock.lacing === BlockLacing.None) {
                expandedBlocks.push(originalBlock);
                continue;
            }
            // Content encodings apply to each frame, excluding the lacing data, so the frames get decoded lazily later
            const slice = _reader_js__WEBPACK_IMPORTED_MODULE_10__/* .FileSlice */ .x$.tempFromBytes(originalBlock.data);
            if (slice.length === 0) {
                throw new Error('Invalid laced block: no data.');
            }
            const frameSizes = [];
            const frameCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readU8 */ .eo)(slice) + 1;
            switch (originalBlock.lacing) {
                case BlockLacing.Xiph:
                    {
                        let totalUsedSize = 0;
                        // Xiph lacing, just like in Ogg
                        for (let i = 0; i < frameCount - 1; i++) {
                            let frameSize = 0;
                            while (slice.bufferPos < slice.length) {
                                const value = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readU8 */ .eo)(slice);
                                frameSize += value;
                                if (value < 255) {
                                    frameSizes.push(frameSize);
                                    totalUsedSize += frameSize;
                                    break;
                                }
                            }
                        }
                        // Compute the last frame's size from whatever's left
                        frameSizes.push(slice.length - (slice.bufferPos + totalUsedSize));
                    }
                    ;
                    break;
                case BlockLacing.FixedSize:
                    {
                        // Fixed size lacing: all frames have same size
                        const totalDataSize = slice.length - 1; // Minus the frame count byte
                        const frameSize = Math.floor(totalDataSize / frameCount);
                        for (let i = 0; i < frameCount; i++) {
                            frameSizes.push(frameSize);
                        }
                    }
                    ;
                    break;
                case BlockLacing.Ebml:
                    {
                        if (frameCount === 1) {
                            // The only frame is also the last one, whose size is never coded
                            frameSizes.push(slice.length - slice.bufferPos);
                            break;
                        }
                        // EBML lacing: first size absolute, subsequent ones are coded as signed differences from the last
                        const firstResult = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readVarInt */ .pT)(slice);
                        if (firstResult === null) {
                            throw new Error('Invalid EBML lacing: bad frame size.');
                        }
                        let currentSize = firstResult;
                        frameSizes.push(currentSize);
                        let totalUsedSize = currentSize;
                        for (let i = 1; i < frameCount - 1; i++) {
                            const startPos = slice.bufferPos;
                            const diffResult = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readVarInt */ .pT)(slice);
                            if (diffResult === null) {
                                throw new Error('Invalid EBML lacing: bad frame size.');
                            }
                            const unsignedDiff = diffResult;
                            const width = slice.bufferPos - startPos;
                            const bias = (1 << (width * 7 - 1)) - 1; // Typo-corrected version of 2^((7*n)-1)^-1
                            const diff = unsignedDiff - bias;
                            currentSize += diff;
                            frameSizes.push(currentSize);
                            totalUsedSize += currentSize;
                        }
                        // Compute the last frame's size from whatever's left
                        frameSizes.push(slice.length - (slice.bufferPos + totalUsedSize));
                    }
                    ;
                    break;
                default: (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(false);
            }
            // Every frame must hold actual data; this also catches frame sizes that exceed the block
            if (frameSizes.length !== frameCount || frameSizes.some(x => x <= 0)) {
                throw new Error('Invalid block lacing: frame sizes don\'t match the block.');
            }
            const blockDuration = originalBlock.duration || Math.round(frameCount * (track.defaultDuration ?? 0));
            // Now, let's replace the block with one block per frame
            for (let i = 0; i < frameCount; i++) {
                const frameSize = frameSizes[i];
                const frameData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, frameSize);
                // Distribute timestamps evenly across the block duration while staying on the tick grid
                const frameStart = Math.floor(blockDuration * i / frameCount);
                const frameEnd = Math.floor(blockDuration * (i + 1) / frameCount);
                expandedBlocks.push({
                    timestamp: originalBlock.timestamp + frameStart,
                    duration: frameEnd - frameStart,
                    isKeyFrame: originalBlock.isKeyFrame,
                    data: frameData,
                    lacing: BlockLacing.None,
                    decoded: originalBlock.decoded,
                    postProcessed: false,
                    mainAdditional: originalBlock.mainAdditional,
                });
            }
        }
        return expandedBlocks;
    }
    async loadSegmentMetadata(segment) {
        for (const seekEntry of segment.seekEntries) {
            if (seekEntry.id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tags && !segment.tagsSeen) {
                // We need to load the tags
            }
            else if (seekEntry.id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Attachments && !segment.attachmentsSeen) {
                // We need to load the attachments
            }
            else {
                continue;
            }
            if (!this.claimSeekTarget(segment.dataStartPos + seekEntry.segmentPosition)) {
                continue;
            }
            let slice = this.reader.requestSliceRange(segment.dataStartPos + seekEntry.segmentPosition, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice)
                continue;
            const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
            if (!header || header.id !== seekEntry.id)
                continue;
            const { size } = header;
            (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
            let dataSlice = this.reader.requestSlice(slice.filePos, size);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(dataSlice))
                dataSlice = await dataSlice;
            if (dataSlice) {
                // No awaiting while the segment is set, so concurrent calls can't interfere with each other
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(!this.currentSegment);
                this.currentSegment = segment;
                try {
                    this.readContiguousElements(dataSlice);
                }
                finally {
                    this.currentSegment = null;
                }
            }
            // Mark as seen
            if (seekEntry.id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tags) {
                segment.tagsSeen = true;
            }
            else if (seekEntry.id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Attachments) {
                segment.attachmentsSeen = true;
            }
        }
    }
    claimSeekTarget(position) {
        if (this.claimedSeekTargets.has(position)) {
            return false;
        }
        this.claimedSeekTargets.add(position);
        return true;
    }
    readContiguousElements(slice, stopIds) {
        if (this.elementNestingDepth === MAX_ELEMENT_NESTING_DEPTH) {
            throw new Error('Invalid file: elements are nested too deeply.');
        }
        this.elementNestingDepth++;
        try {
            while (slice.remainingLength >= _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De) {
                const startPos = slice.filePos;
                const foundElement = this.traverseElement(slice, stopIds);
                if (!foundElement) {
                    return startPos;
                }
            }
            return slice.filePos;
        }
        finally {
            this.elementNestingDepth--;
        }
    }
    traverseElement(slice, stopIds) {
        const header = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
        if (!header) {
            return false;
        }
        if (stopIds && stopIds.includes(header.id)) {
            return false;
        }
        const { id, size } = header;
        const dataStartPos = slice.filePos;
        (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .assertDefinedSize */ .p)(size);
        if (dataStartPos + size > slice.end) {
            return false; // The element doesn't fit into its parent
        }
        switch (id) {
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DocType:
                {
                    this.isWebM = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readAsciiString */ .IX)(slice, size) === 'webm';
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Seek:
                {
                    if (!this.currentSegment)
                        break;
                    const seekEntry = { id: -1, segmentPosition: -1 };
                    this.currentSegment.seekEntries.push(seekEntry);
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    if (seekEntry.id === -1 || seekEntry.segmentPosition === -1) {
                        this.currentSegment.seekEntries.pop();
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekID:
                {
                    const lastSeekEntry = this.currentSegment?.seekEntries[this.currentSegment.seekEntries.length - 1];
                    if (!lastSeekEntry)
                        break;
                    lastSeekEntry.id = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SeekPosition:
                {
                    const lastSeekEntry = this.currentSegment?.seekEntries[this.currentSegment.seekEntries.length - 1];
                    if (!lastSeekEntry)
                        break;
                    lastSeekEntry.segmentPosition = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TimestampScale:
                {
                    if (!this.currentSegment)
                        break;
                    // Empty elements take their default value
                    const timestampScale = size === 0 ? 1e6 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    if (timestampScale === 0) {
                        throw new Error('Invalid TimestampScale element: must not be 0.');
                    }
                    this.currentSegment.timestampScale = timestampScale;
                    this.currentSegment.timestampFactor = 1e9 / timestampScale;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Duration:
                {
                    if (!this.currentSegment)
                        break;
                    this.currentSegment.duration = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DateUTC:
                {
                    if (!this.currentSegment)
                        break;
                    const nanoseconds = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readSignedBigInt */ .ss)(slice, size);
                    this.currentSegment.metadataTags.creationTime = new Date(_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBML_DATE_EPOCH */ .O9 + Number(nanoseconds / 1000000n));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Title:
                {
                    if (!this.currentSegment)
                        break;
                    this.currentSegment.metadataTags.title ??= (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TrackEntry:
                {
                    if (!this.currentSegment)
                        break;
                    this.currentTrack = {
                        id: -1,
                        segment: this.currentSegment,
                        demuxer: this,
                        clusterPositionCache: [],
                        cuePoints: [],
                        disposition: {
                            ..._metadata_js__WEBPACK_IMPORTED_MODULE_4__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
                            primary: false,
                        },
                        trackBacking: null,
                        codecId: null,
                        codecPrivate: null,
                        defaultDuration: null,
                        defaultDurationNs: null,
                        codecDelay: 0,
                        codecDelayNs: 0,
                        name: null,
                        languageCode: 'eng', // The default in Matroska
                        hasLanguageBcp47: false,
                        decodingInstructions: [],
                        info: null,
                    };
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    // Check if track was disabled during parsing (e.g., by FlagEnabled being 0)
                    if (!this.currentTrack) {
                        break;
                    }
                    if (this.currentTrack.decodingInstructions.some((instruction) => {
                        return instruction.data?.type !== 'decompress'
                            || instruction.scope !== ContentEncodingScope.Block
                            || instruction.data.algorithm !== ContentCompAlgo.HeaderStripping;
                    })) {
                        _logging_js__WEBPACK_IMPORTED_MODULE_3__/* .Logging */ .y._warn(`Track #${this.currentTrack.id} has an unsupported content encoding; dropping.`);
                        this.currentTrack = null;
                    }
                    if (this.currentTrack && this.currentSegment.idToTrack.has(this.currentTrack.id)) {
                        // Blocks can't tell the tracks apart
                        _logging_js__WEBPACK_IMPORTED_MODULE_3__/* .Logging */ .y._warn(`Track #${this.currentTrack.id} is defined more than once; dropping.`);
                        this.currentTrack = null;
                    }
                    if (this.currentTrack
                        && this.currentTrack.id !== -1
                        && this.currentTrack.codecId
                        && this.currentTrack.info) {
                        const slashIndex = this.currentTrack.codecId.indexOf('/');
                        const codecIdWithoutSuffix = slashIndex === -1
                            ? this.currentTrack.codecId
                            : this.currentTrack.codecId.slice(0, slashIndex);
                        if (this.currentTrack.info.type === 'video'
                            && this.currentTrack.info.width !== -1
                            && this.currentTrack.info.height !== -1) {
                            this.currentTrack.info.squarePixelWidth = this.currentTrack.info.width;
                            this.currentTrack.info.squarePixelHeight = this.currentTrack.info.height;
                            let displayWidth = this.currentTrack.info.displayWidth;
                            let displayHeight = this.currentTrack.info.displayHeight;
                            // With two views packed into one frame, the display size is that of a single view instead.
                            // See https://www.matroska.org/technical/notes.html#multi-planar-and-3d-videos
                            const stereoMode = this.currentTrack.info.stereoMode;
                            if (displayWidth !== null && [1, 8, 9, 11].includes(stereoMode)) {
                                displayWidth *= 2; // Side by side or column interleaved
                            }
                            if (displayHeight !== null && [2, 3, 6, 7].includes(stereoMode)) {
                                displayHeight *= 2; // Top-bottom or row interleaved
                            }
                            if (this.currentTrack.info.displayUnit === 0) {
                                displayWidth ??= this.currentTrack.info.width;
                                displayHeight ??= this.currentTrack.info.height;
                            }
                            if (this.currentTrack.info.displayUnit !== 4 // "unknown"
                                && displayWidth !== null
                                && displayHeight !== null) {
                                const num = displayWidth * this.currentTrack.info.height;
                                const den = displayHeight * this.currentTrack.info.width;
                                if (num > 0 && den > 0) {
                                    if (num > den) {
                                        this.currentTrack.info.squarePixelWidth = Math.round(this.currentTrack.info.width * num / den);
                                    }
                                    else {
                                        this.currentTrack.info.squarePixelHeight = Math.round(this.currentTrack.info.height * den / num);
                                    }
                                }
                            }
                            if (this.currentTrack.codecId === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.avc) {
                                this.currentTrack.info.codec = 'avc';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (this.currentTrack.codecId === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.hevc) {
                                this.currentTrack.info.codec = 'hevc';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.vp8) {
                                this.currentTrack.info.codec = 'vp8';
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.vp9) {
                                this.currentTrack.info.codec = 'vp9';
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.av1) {
                                this.currentTrack.info.codec = 'av1';
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.prores) {
                                const format = this.currentTrack.codecPrivate
                                    ? _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .textDecoder */ .su.decode(this.currentTrack.codecPrivate)
                                    : '';
                                if (_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .PRORES_FOURCCS */ .Y2.includes(format)) {
                                    this.currentTrack.info.codec = 'prores';
                                    this.currentTrack.info.proresFormat = format;
                                }
                                else {
                                    // Either an invalid string or ProRes RAW, which we don't support yet (it's a
                                    // different codec).
                                }
                            }
                            const videoTrack = this.currentTrack;
                            this.currentTrack.trackBacking = new MatroskaVideoTrackBacking(videoTrack);
                            this.currentSegment.tracks.push(this.currentTrack);
                            this.currentSegment.idToTrack.set(this.currentTrack.id, this.currentTrack);
                        }
                        else if (this.currentTrack.info.type === 'audio') {
                            if (this.currentTrack.info.outputSampleRate !== null) {
                                this.currentTrack.info.sampleRate = this.currentTrack.info.outputSampleRate;
                            }
                            if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.aac) {
                                this.currentTrack.info.codec = 'aac';
                                this.currentTrack.info.aacCodecInfo = {
                                    isMpeg2: this.currentTrack.codecId.includes('MPEG2'),
                                    objectType: null,
                                };
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                                if (!this.currentTrack.codecPrivate
                                    && this.currentTrack.codecId !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.aac) {
                                    // Legacy codec IDs like A_AAC/MPEG4/LC/SBR name the profile instead of a CodecPrivate
                                    const profile = this.currentTrack.codecId.split('/')[2] ?? '';
                                    const objectType = ['MAIN', 'LC', 'SSR', 'LTP'].indexOf(profile) + 1;
                                    if (objectType === 0) {
                                        throw new Error(`Unknown Matroska AAC codec ID '${this.currentTrack.codecId}'.`);
                                    }
                                    const usesSbr = this.currentTrack.codecId.endsWith('/SBR');
                                    if (usesSbr && this.currentTrack.info.outputSampleRate === null) {
                                        this.currentTrack.info.sampleRate *= 2;
                                    }
                                    this.currentTrack.info.codecDescription = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .buildAacAudioSpecificConfig */ .Wz)({
                                        objectType: usesSbr ? 5 : objectType,
                                        outputSampleRate: this.currentTrack.info.sampleRate,
                                        outputNumberOfChannels: this.currentTrack.info.numberOfChannels,
                                        programConfigElement: null,
                                    });
                                }
                            }
                            else if (this.currentTrack.codecId === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.mp3) {
                                this.currentTrack.info.codec = 'mp3';
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.opus) {
                                this.currentTrack.info.codec = 'opus';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                                this.currentTrack.info.sampleRate = _codec_js__WEBPACK_IMPORTED_MODULE_1__/* .OPUS_SAMPLE_RATE */ .yo; // Always the same
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.vorbis) {
                                this.currentTrack.info.codec = 'vorbis';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.flac) {
                                this.currentTrack.info.codec = 'flac';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.ac3) {
                                this.currentTrack.info.codec = 'ac3';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.eac3) {
                                this.currentTrack.info.codec = 'eac3';
                                this.currentTrack.info.codecDescription = this.currentTrack.codecPrivate;
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.dts) {
                                this.currentTrack.info.codec = 'dts';
                                if (this.currentTrack.codecId === 'A_DTS/EXPRESS') {
                                    this.currentTrack.info.dtsFormat = 'dtse';
                                }
                                else if (this.currentTrack.codecId === 'A_DTS/LOSSLESS') {
                                    this.currentTrack.info.dtsFormat = 'dtsl';
                                }
                            }
                            else if (codecIdWithoutSuffix === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .CODEC_STRING_MAP */ .oo.truehd) {
                                this.currentTrack.info.codec = 'truehd';
                            }
                            else if (this.currentTrack.codecId === 'A_PCM/INT/LIT') {
                                if (this.currentTrack.info.bitDepth === 8) {
                                    this.currentTrack.info.codec = 'pcm-u8';
                                }
                                else if (this.currentTrack.info.bitDepth === 16) {
                                    this.currentTrack.info.codec = 'pcm-s16';
                                }
                                else if (this.currentTrack.info.bitDepth === 24) {
                                    this.currentTrack.info.codec = 'pcm-s24';
                                }
                                else if (this.currentTrack.info.bitDepth === 32) {
                                    this.currentTrack.info.codec = 'pcm-s32';
                                }
                            }
                            else if (this.currentTrack.codecId === 'A_PCM/INT/BIG') {
                                if (this.currentTrack.info.bitDepth === 8) {
                                    this.currentTrack.info.codec = 'pcm-u8';
                                }
                                else if (this.currentTrack.info.bitDepth === 16) {
                                    this.currentTrack.info.codec = 'pcm-s16be';
                                }
                                else if (this.currentTrack.info.bitDepth === 24) {
                                    this.currentTrack.info.codec = 'pcm-s24be';
                                }
                                else if (this.currentTrack.info.bitDepth === 32) {
                                    this.currentTrack.info.codec = 'pcm-s32be';
                                }
                            }
                            else if (this.currentTrack.codecId === 'A_PCM/FLOAT/IEEE') {
                                if (this.currentTrack.info.bitDepth === 32) {
                                    this.currentTrack.info.codec = 'pcm-f32';
                                }
                                else if (this.currentTrack.info.bitDepth === 64) {
                                    this.currentTrack.info.codec = 'pcm-f64';
                                }
                            }
                            const audioTrack = this.currentTrack;
                            this.currentTrack.trackBacking = new MatroskaAudioTrackBacking(audioTrack);
                            this.currentSegment.tracks.push(this.currentTrack);
                            this.currentSegment.idToTrack.set(this.currentTrack.id, this.currentTrack);
                        }
                    }
                    this.currentTrack = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TrackNumber:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.id = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TrackType:
                {
                    if (!this.currentTrack)
                        break;
                    const type = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    if (type === 1) {
                        this.currentTrack.info = {
                            type: 'video',
                            width: -1,
                            height: -1,
                            displayWidth: null,
                            displayHeight: null,
                            displayUnit: 0, // Pixels
                            stereoMode: 0, // Mono
                            squarePixelWidth: -1,
                            squarePixelHeight: -1,
                            horizontalScale: 1,
                            verticalScale: 1,
                            rotation: 0,
                            codec: null,
                            codecDescription: null,
                            colorSpace: { ..._misc_js__WEBPACK_IMPORTED_MODULE_5__/* .EMPTY_COLOR_SPACE */ .jW },
                            alphaMode: false,
                            proresFormat: null,
                        };
                    }
                    else if (type === 2) {
                        this.currentTrack.info = {
                            type: 'audio',
                            numberOfChannels: 1, // Default value
                            sampleRate: 8000, // Default value
                            outputSampleRate: null,
                            bitDepth: -1,
                            codec: null,
                            codecDescription: null,
                            aacCodecInfo: null,
                            dtsFormat: null,
                        };
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagEnabled:
                {
                    if (!this.currentTrack)
                        break;
                    const enabled = size === 0 ? 1 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    if (!enabled) {
                        this.currentTrack = null;
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagDefault:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.default = size === 0 || !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagForced:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.forced = !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagOriginal:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.original = !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagHearingImpaired:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.hearingImpaired = !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagVisualImpaired:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.visuallyImpaired = !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FlagCommentary:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.disposition.commentary = !!(0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CodecID:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.codecId = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readAsciiString */ .IX)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CodecPrivate:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.codecPrivate = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DefaultDuration:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.defaultDurationNs = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CodecDelay:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.codecDelayNs = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Name:
                {
                    if (!this.currentTrack)
                        break;
                    this.currentTrack.name = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Language:
                {
                    if (!this.currentTrack)
                        break;
                    if (this.currentTrack.hasLanguageBcp47) {
                        // LanguageBCP47 was present, which takes precedence
                        break;
                    }
                    this.currentTrack.languageCode = size === 0 ? 'eng' : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readAsciiString */ .IX)(slice, size);
                    if (!(0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isIso639Dash2LanguageCode */ .Nu)(this.currentTrack.languageCode)) {
                        this.currentTrack.languageCode = _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .UNDETERMINED_LANGUAGE */ .IR;
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.LanguageBCP47:
                {
                    if (!this.currentTrack)
                        break;
                    const bcp47 = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readAsciiString */ .IX)(slice, size);
                    const languageSubtag = bcp47.split('-')[0];
                    if (languageSubtag) {
                        // Technically invalid, for now: The language subtag might be a language code from ISO 639-1,
                        // ISO 639-2, ISO 639-3, ISO 639-5 or some other thing (source: Wikipedia). But, `languageCode` is
                        // documented as ISO 639-2. Changing the definition would be a breaking change. This will get
                        // cleaned up in the future by defining languageCode to be BCP 47 instead.
                        this.currentTrack.languageCode = languageSubtag;
                    }
                    else {
                        this.currentTrack.languageCode = _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .UNDETERMINED_LANGUAGE */ .IR;
                    }
                    this.currentTrack.hasLanguageBcp47 = true;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Video:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.PixelWidth:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.width = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.PixelHeight:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.height = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DisplayWidth:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.displayWidth = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DisplayHeight:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.displayHeight = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.DisplayUnit:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.displayUnit = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.StereoMode:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.stereoMode = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.AlphaMode:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.currentTrack.info.alphaMode = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size) === 1;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Colour:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.MatrixCoefficients:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    const matrixCoefficients = size === 0 ? 2 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    const mapped = _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .MATRIX_COEFFICIENTS_MAP_INVERSE */ .fl[matrixCoefficients];
                    this.currentTrack.info.colorSpace.matrix = mapped;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Range:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    const range = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    this.currentTrack.info.colorSpace.fullRange = range === 1 || range === 2
                        ? range === 2
                        : undefined;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TransferCharacteristics:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    const transferCharacteristics = size === 0 ? 2 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    const mapped = _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .TRANSFER_CHARACTERISTICS_MAP_INVERSE */ .x_[transferCharacteristics];
                    this.currentTrack.info.colorSpace.transfer = mapped;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Primaries:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    const primaries = size === 0 ? 2 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    const mapped = _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .COLOR_PRIMARIES_MAP_INVERSE */ .BL[primaries];
                    this.currentTrack.info.colorSpace.primaries = mapped;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Projection:
                {
                    if (this.currentTrack?.info?.type !== 'video')
                        break;
                    const info = this.currentTrack.info;
                    const projection = {
                        type: 0, // Rectangular
                        yaw: 0,
                        pitch: 0,
                        roll: 0,
                    };
                    this.currentProjection = projection;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    this.currentProjection = null;
                    if (projection.type !== 0)
                        break;
                    // Yaw and pitch rotate the frame in 3D space about the vertical and horizontal axis respectively. When
                    // snapped to multiples of 90 degrees, that amounts to scaling each axis by the cosine, which models
                    // flips.
                    const angleToScale = (angle) => {
                        try {
                            return Math.round(Math.cos((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .normalizeRotation */ .qT)(angle) * _misc_js__WEBPACK_IMPORTED_MODULE_5__/* .DEG_TO_RAD */ .Td));
                        }
                        catch {
                            return 1; // It wasn't a valid rotation
                        }
                    };
                    info.horizontalScale = angleToScale(projection.yaw);
                    info.verticalScale = angleToScale(projection.pitch);
                    try {
                        info.rotation = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .normalizeRotation */ .qT)(-projection.roll); // Convert counter-clockwise to clockwise
                    }
                    catch {
                        // It wasn't a valid rotation
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ProjectionType:
                {
                    if (!this.currentProjection)
                        break;
                    this.currentProjection.type = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ProjectionPoseYaw:
                {
                    if (!this.currentProjection)
                        break;
                    this.currentProjection.yaw = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ProjectionPosePitch:
                {
                    if (!this.currentProjection)
                        break;
                    this.currentProjection.pitch = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ProjectionPoseRoll:
                {
                    if (!this.currentProjection)
                        break;
                    this.currentProjection.roll = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Audio:
                {
                    if (this.currentTrack?.info?.type !== 'audio')
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SamplingFrequency:
                {
                    if (this.currentTrack?.info?.type !== 'audio')
                        break;
                    const sampleRate = size === 0 ? 8000 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                    if (!(sampleRate > 0) || !Number.isFinite(sampleRate)) {
                        throw new Error('Invalid SamplingFrequency element: must be a positive, finite number.');
                    }
                    this.currentTrack.info.sampleRate = sampleRate;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.OutputSamplingFrequency:
                {
                    if (this.currentTrack?.info?.type !== 'audio')
                        break;
                    const outputSampleRate = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readFloat */ .zH)(slice, size);
                    if (!(outputSampleRate > 0) || !Number.isFinite(outputSampleRate)) {
                        throw new Error('Invalid OutputSamplingFrequency element: must be a positive, finite number.');
                    }
                    this.currentTrack.info.outputSampleRate = outputSampleRate;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Channels:
                {
                    if (this.currentTrack?.info?.type !== 'audio')
                        break;
                    const numberOfChannels = size === 0 ? 1 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    if (numberOfChannels === 0) {
                        throw new Error('Invalid Channels element: must not be 0.');
                    }
                    this.currentTrack.info.numberOfChannels = numberOfChannels;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BitDepth:
                {
                    if (this.currentTrack?.info?.type !== 'audio')
                        break;
                    this.currentTrack.info.bitDepth = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CuePoint:
                {
                    if (!this.currentSegment)
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    this.currentCueTime = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CueTime:
                {
                    this.currentCueTime = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CueTrackPositions:
                {
                    if (this.currentCueTime === null || !this.currentSegment)
                        break;
                    const cuePoint = { time: this.currentCueTime, trackId: -1, clusterPosition: -1 };
                    this.currentSegment.cuePoints.push(cuePoint);
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    if (cuePoint.trackId === -1 || cuePoint.clusterPosition === -1) {
                        this.currentSegment.cuePoints.pop();
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CueTrack:
                {
                    const lastCuePoint = this.currentSegment?.cuePoints[this.currentSegment.cuePoints.length - 1];
                    if (!lastCuePoint)
                        break;
                    lastCuePoint.trackId = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.CueClusterPosition:
                {
                    const lastCuePoint = this.currentSegment?.cuePoints[this.currentSegment.cuePoints.length - 1];
                    if (!lastCuePoint)
                        break;
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(this.currentSegment);
                    lastCuePoint.clusterPosition = this.currentSegment.dataStartPos + (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Timestamp:
                {
                    if (!this.currentCluster)
                        break;
                    this.currentCluster.timestamp = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SimpleBlock:
                {
                    if (!this.currentCluster)
                        break;
                    const blockSlice = slice.slice(dataStartPos, size);
                    const trackNumber = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readVarInt */ .pT)(blockSlice);
                    if (trackNumber === null || blockSlice.remainingLength < 3)
                        break;
                    const trackData = this.getTrackDataInCluster(this.currentCluster, trackNumber);
                    if (!trackData)
                        break; // Not a track we care about
                    const relativeTimestamp = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readI16Be */ .iH)(blockSlice);
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readU8 */ .eo)(blockSlice);
                    const lacing = (flags >> 1) & 0x3; // If the block is laced, we'll expand it later
                    const isKeyFrame = !!(flags & 0x80);
                    const blockData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(blockSlice, blockSlice.remainingLength);
                    const hasDecodingInstructions = trackData.track.decodingInstructions.length > 0;
                    trackData.blocks.push({
                        timestamp: relativeTimestamp, // We'll add the cluster's timestamp to this later
                        duration: 0, // Will set later
                        isKeyFrame,
                        data: blockData,
                        lacing,
                        decoded: !hasDecodingInstructions,
                        postProcessed: false,
                        mainAdditional: null,
                    });
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockGroup:
                {
                    if (!this.currentCluster)
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    this.currentBlock = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Block:
                {
                    if (!this.currentCluster)
                        break;
                    const blockSlice = slice.slice(dataStartPos, size);
                    const trackNumber = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readVarInt */ .pT)(blockSlice);
                    if (trackNumber === null || blockSlice.remainingLength < 3)
                        break;
                    const trackData = this.getTrackDataInCluster(this.currentCluster, trackNumber);
                    if (!trackData)
                        break;
                    const relativeTimestamp = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readI16Be */ .iH)(blockSlice);
                    const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readU8 */ .eo)(blockSlice);
                    const lacing = (flags >> 1) & 0x3; // If the block is laced, we'll expand it later
                    const blockData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(blockSlice, blockSlice.remainingLength);
                    const hasDecodingInstructions = trackData.track.decodingInstructions.length > 0;
                    this.currentBlock = {
                        timestamp: relativeTimestamp, // We'll add the cluster's timestamp to this later
                        duration: 0, // Will set later
                        isKeyFrame: true,
                        data: blockData,
                        lacing,
                        decoded: !hasDecodingInstructions,
                        postProcessed: false,
                        mainAdditional: null,
                    };
                    trackData.blocks.push(this.currentBlock);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockAdditions:
                {
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockMore:
                {
                    // Nested elements may modify the current block, so hold onto it
                    const block = this.currentBlock;
                    if (!block)
                        break;
                    const blockAdditional = {
                        addId: 1,
                        data: null,
                    };
                    this.currentBlockAdditional = blockAdditional;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    if (blockAdditional.data && blockAdditional.addId === 1) {
                        block.mainAdditional = blockAdditional.data;
                    }
                    this.currentBlockAdditional = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockAdditional:
                {
                    if (!this.currentBlockAdditional)
                        break;
                    this.currentBlockAdditional.data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockAddID:
                {
                    if (!this.currentBlockAdditional)
                        break;
                    this.currentBlockAdditional.addId = size === 0 ? 1 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.BlockDuration:
                {
                    if (!this.currentBlock)
                        break;
                    this.currentBlock.duration = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ReferenceBlock:
                {
                    if (!this.currentBlock)
                        break;
                    this.currentBlock.isKeyFrame = false;
                    // We ignore the actual value here, we just use the reference as an indicator for "not a key frame".
                    // This is in line with FFmpeg's behavior.
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Tag:
                {
                    this.currentTagTargetIsMovie = true;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Targets:
                {
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TargetTypeValue:
                {
                    const targetTypeValue = size === 0 ? 50 : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                    if (targetTypeValue !== 50) {
                        this.currentTagTargetIsMovie = false;
                    }
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagTrackUID:
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagEditionUID:
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagChapterUID:
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagAttachmentUID:
                {
                    this.currentTagTargetIsMovie = false;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.SimpleTag:
                {
                    if (!this.currentTagTargetIsMovie)
                        break;
                    this.currentSimpleTagName = null;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagName:
                {
                    this.currentSimpleTagName = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagString:
                {
                    if (!this.currentSimpleTagName)
                        break;
                    const value = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                    this.processTagValue(this.currentSimpleTagName, value);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.TagBinary:
                {
                    if (!this.currentSimpleTagName)
                        break;
                    const value = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, size);
                    this.processTagValue(this.currentSimpleTagName, value);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.AttachedFile:
                {
                    if (!this.currentSegment || this.currentAttachedFile)
                        break; // Nested attached files make no sense
                    this.currentAttachedFile = {
                        fileUid: null,
                        fileName: null,
                        fileMediaType: null,
                        fileData: null,
                        fileDescription: null,
                    };
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    const tags = this.currentSegment.metadataTags;
                    if (this.currentAttachedFile.fileUid && this.currentAttachedFile.fileData) {
                        // All attached files get surfaced in the `raw` metadata tags
                        tags.raw ??= {};
                        tags.raw[this.currentAttachedFile.fileUid.toString()] = new _metadata_js__WEBPACK_IMPORTED_MODULE_4__/* .AttachedFile */ .VF(this.currentAttachedFile.fileData, this.currentAttachedFile.fileMediaType ?? undefined, this.currentAttachedFile.fileName ?? undefined, this.currentAttachedFile.fileDescription ?? undefined);
                    }
                    // Only process image attachments
                    if (this.currentAttachedFile.fileMediaType?.startsWith('image/') && this.currentAttachedFile.fileData) {
                        const fileName = this.currentAttachedFile.fileName;
                        let kind = 'unknown';
                        if (fileName) {
                            const lowerName = fileName.toLowerCase();
                            if (lowerName.startsWith('cover.')) {
                                kind = 'coverFront';
                            }
                            else if (lowerName.startsWith('back.')) {
                                kind = 'coverBack';
                            }
                        }
                        tags.images ??= [];
                        tags.images.push({
                            data: this.currentAttachedFile.fileData,
                            mimeType: this.currentAttachedFile.fileMediaType,
                            kind,
                            name: this.currentAttachedFile.fileName ?? undefined,
                            description: this.currentAttachedFile.fileDescription ?? undefined,
                        });
                    }
                    this.currentAttachedFile = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FileUID:
                {
                    if (!this.currentAttachedFile)
                        break;
                    this.currentAttachedFile.fileUid = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedBigInt */ .Ry)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FileName:
                {
                    if (!this.currentAttachedFile)
                        break;
                    this.currentAttachedFile.fileName = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FileMediaType:
                {
                    if (!this.currentAttachedFile)
                        break;
                    this.currentAttachedFile.fileMediaType = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readAsciiString */ .IX)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FileData:
                {
                    if (!this.currentAttachedFile)
                        break;
                    this.currentAttachedFile.fileData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.FileDescription:
                {
                    if (!this.currentAttachedFile)
                        break;
                    this.currentAttachedFile.fileDescription = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnicodeString */ .jR)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentEncodings:
                {
                    // Nested elements may modify the current track, so hold onto it
                    const track = this.currentTrack;
                    if (!track)
                        break;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    // "**MUST** start with the `ContentEncoding` with the highest `ContentEncodingOrder`"
                    track.decodingInstructions.sort((a, b) => b.order - a.order);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentEncoding:
                {
                    const track = this.currentTrack;
                    if (!track)
                        break;
                    const instruction = {
                        order: 0,
                        scope: ContentEncodingScope.Block,
                        data: null,
                    };
                    this.currentDecodingInstruction = instruction;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    if (instruction.data) {
                        track.decodingInstructions.push(instruction);
                    }
                    this.currentDecodingInstruction = null;
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentEncodingOrder:
                {
                    if (!this.currentDecodingInstruction)
                        break;
                    this.currentDecodingInstruction.order = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentEncodingScope:
                {
                    if (!this.currentDecodingInstruction)
                        break;
                    this.currentDecodingInstruction.scope = size === 0
                        ? ContentEncodingScope.Block
                        : (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentCompression:
                {
                    if (!this.currentDecodingInstruction)
                        break;
                    this.currentDecodingInstruction.data = {
                        type: 'decompress',
                        algorithm: ContentCompAlgo.Zlib,
                        settings: null,
                    };
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentCompAlgo:
                {
                    if (this.currentDecodingInstruction?.data?.type !== 'decompress')
                        break;
                    this.currentDecodingInstruction.data.algorithm = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readUnsignedInt */ .dl)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentCompSettings:
                {
                    if (this.currentDecodingInstruction?.data?.type !== 'decompress')
                        break;
                    this.currentDecodingInstruction.data.settings = (0,_reader_js__WEBPACK_IMPORTED_MODULE_10__/* .readBytes */ .io)(slice, size);
                }
                ;
                break;
            case _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.ContentEncryption:
                {
                    if (!this.currentDecodingInstruction)
                        break;
                    this.currentDecodingInstruction.data = {
                        type: 'decrypt',
                    };
                }
                ;
                break;
        }
        slice.filePos = dataStartPos + size;
        return true;
    }
    decodeBlockData(track, rawData) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(track.decodingInstructions.length > 0); // This method shouldn't be called otherwise
        let currentData = rawData;
        for (const instruction of track.decodingInstructions) {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(instruction.data);
            switch (instruction.data.type) {
                case 'decompress':
                    {
                        switch (instruction.data.algorithm) {
                            case ContentCompAlgo.HeaderStripping:
                                {
                                    if (instruction.data.settings && instruction.data.settings.length > 0) {
                                        const prefix = instruction.data.settings;
                                        const newData = new Uint8Array(prefix.length + currentData.length);
                                        newData.set(prefix, 0);
                                        newData.set(currentData, prefix.length);
                                        currentData = newData;
                                    }
                                }
                                ;
                                break;
                            default:
                                {
                                    // Unhandled
                                }
                                ;
                        }
                    }
                    ;
                    break;
                default:
                    {
                        // Unhandled
                    }
                    ;
            }
        }
        return currentData;
    }
    processTagValue(name, value) {
        if (!this.currentSegment?.metadataTags)
            return;
        const metadataTags = this.currentSegment.metadataTags;
        metadataTags.raw ??= {};
        metadataTags.raw[name] ??= value;
        if (typeof value === 'string') {
            switch (name.toLowerCase()) {
                case 'title':
                    {
                        metadataTags.title ??= value;
                    }
                    ;
                    break;
                case 'description':
                    {
                        metadataTags.description ??= value;
                    }
                    ;
                    break;
                case 'artist':
                    {
                        metadataTags.artist ??= value;
                    }
                    ;
                    break;
                case 'album':
                    {
                        metadataTags.album ??= value;
                    }
                    ;
                    break;
                case 'album_artist':
                    {
                        metadataTags.albumArtist ??= value;
                    }
                    ;
                    break;
                case 'genre':
                    {
                        metadataTags.genre ??= value;
                    }
                    ;
                    break;
                case 'bpm':
                    {
                        const bpm = Number.parseInt(value, 10);
                        if (Number.isInteger(bpm) && bpm > 0) {
                            metadataTags.beatsPerMinute ??= bpm;
                        }
                    }
                    ;
                    break;
                case 'comment':
                    {
                        metadataTags.comment ??= value;
                    }
                    ;
                    break;
                case 'lyrics':
                    {
                        metadataTags.lyrics ??= value;
                    }
                    ;
                    break;
                case 'date':
                    {
                        const date = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .parseIsoSuffix */ .G4)(value);
                        if (date) {
                            metadataTags.date ??= date;
                        }
                    }
                    ;
                    break;
                case 'track_number':
                case 'part_number':
                    {
                        const parts = value.split('/');
                        const trackNum = Number.parseInt(parts[0], 10);
                        const tracksTotal = parts[1] && Number.parseInt(parts[1], 10);
                        if (Number.isInteger(trackNum) && trackNum > 0) {
                            metadataTags.trackNumber ??= trackNum;
                        }
                        if (tracksTotal && Number.isInteger(tracksTotal) && tracksTotal > 0) {
                            metadataTags.tracksTotal ??= tracksTotal;
                        }
                    }
                    ;
                    break;
                case 'disc_number':
                case 'disc':
                    {
                        const discParts = value.split('/');
                        const discNum = Number.parseInt(discParts[0], 10);
                        const discsTotal = discParts[1] && Number.parseInt(discParts[1], 10);
                        if (Number.isInteger(discNum) && discNum > 0) {
                            metadataTags.discNumber ??= discNum;
                        }
                        if (discsTotal && Number.isInteger(discsTotal) && discsTotal > 0) {
                            metadataTags.discsTotal ??= discsTotal;
                        }
                    }
                    ;
                    break;
            }
        }
    }
    getDurationFromMetadata(segment) {
        if (segment.duration <= 0) {
            return null;
        }
        const minCodecDelay = Math.min(...segment.tracks.map(x => x.codecDelay));
        // We treat the Duration field as the end timestamp of the segment, since this is what FFmpeg treats it as.
        // The spec unfortunately does not clarify what it means by duration here.
        return (segment.duration - minCodecDelay) / segment.timestampFactor;
    }
}
class MatroskaTrackBacking {
    constructor(internalTrack) {
        this.internalTrack = internalTrack;
        this.packetToClusterLocation = new WeakMap();
    }
    getNumber() {
        const demuxer = this.internalTrack.demuxer;
        const trackType = this.internalTrack.trackBacking.getType();
        let number = 0;
        for (const segment of demuxer.segments) {
            for (const track of segment.tracks) {
                if (track.trackBacking.getType() === trackType) {
                    number++;
                }
                if (track === this.internalTrack) {
                    return number;
                }
            }
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(false);
    }
    getCodec() {
        throw new Error('Not implemented on base class.');
    }
    getInternalCodecId() {
        return this.internalTrack.codecId;
    }
    getName() {
        return this.internalTrack.name;
    }
    getLanguageCode() {
        return this.internalTrack.languageCode;
    }
    getTimeResolution() {
        return this.internalTrack.segment.timestampFactor;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getDisposition() {
        return this.internalTrack.disposition;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        return this.internalTrack.demuxer.getDurationFromMetadata(this.internalTrack.segment);
    }
    async getLiveRefreshInterval() {
        return null;
    }
    async getFirstPacket(options) {
        return this.performClusterLookup(null, (cluster) => {
            const trackData = cluster.trackData.get(this.internalTrack.id);
            if (trackData) {
                return {
                    blockIndex: 0,
                    correctBlockFound: true,
                };
            }
            return {
                blockIndex: -1,
                correctBlockFound: false,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the cues
        Infinity, options);
    }
    intoTimescale(timestamp) {
        // Do a little rounding to catch cases where the result is very close to an integer. If it is, it's likely
        // that the number was originally an integer divided by the timescale. For stability, it's best
        // to return the integer in this case.
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .roundIfAlmostInteger */ .aI)(timestamp * this.internalTrack.segment.timestampFactor)
            + this.internalTrack.codecDelay;
    }
    async getPacket(timestamp, options) {
        const timestampInTimescale = this.intoTimescale(timestamp);
        return this.performClusterLookup(null, (cluster) => {
            const trackData = cluster.trackData.get(this.internalTrack.id);
            if (!trackData) {
                return { blockIndex: -1, correctBlockFound: false };
            }
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .binarySearchLessOrEqual */ .eE)(trackData.presentationTimestamps, timestampInTimescale, x => x.timestamp);
            const blockIndex = index !== -1 ? trackData.presentationTimestamps[index].blockIndex : -1;
            const correctBlockFound = index !== -1 && timestampInTimescale < trackData.endTimestamp;
            return { blockIndex, correctBlockFound };
        }, timestampInTimescale, timestampInTimescale, options);
    }
    async getNextPacket(packet, options) {
        const locationInCluster = this.packetToClusterLocation.get(packet);
        if (locationInCluster === undefined) {
            throw new Error('Packet was not created from this track.');
        }
        return this.performClusterLookup(locationInCluster.cluster, (cluster) => {
            if (cluster === locationInCluster.cluster) {
                const trackData = cluster.trackData.get(this.internalTrack.id);
                if (locationInCluster.blockIndex + 1 < trackData.blocks.length) {
                    // We can simply take the next block in the cluster
                    return {
                        blockIndex: locationInCluster.blockIndex + 1,
                        correctBlockFound: true,
                    };
                }
            }
            else {
                const trackData = cluster.trackData.get(this.internalTrack.id);
                if (trackData) {
                    return {
                        blockIndex: 0,
                        correctBlockFound: true,
                    };
                }
            }
            return {
                blockIndex: -1,
                correctBlockFound: false,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the cues
        Infinity, options);
    }
    async getKeyPacket(timestamp, options) {
        const timestampInTimescale = this.intoTimescale(timestamp);
        return this.performClusterLookup(null, (cluster) => {
            const trackData = cluster.trackData.get(this.internalTrack.id);
            if (!trackData) {
                return { blockIndex: -1, correctBlockFound: false };
            }
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .findLastIndex */ .Kl)(trackData.presentationTimestamps, (x) => {
                const block = trackData.blocks[x.blockIndex];
                return block.isKeyFrame && x.timestamp <= timestampInTimescale;
            });
            const blockIndex = index !== -1 ? trackData.presentationTimestamps[index].blockIndex : -1;
            const correctBlockFound = index !== -1 && timestampInTimescale < trackData.endTimestamp;
            return { blockIndex, correctBlockFound };
        }, timestampInTimescale, timestampInTimescale, options, true);
    }
    async getNextKeyPacket(packet, options) {
        const locationInCluster = this.packetToClusterLocation.get(packet);
        if (locationInCluster === undefined) {
            throw new Error('Packet was not created from this track.');
        }
        return this.performClusterLookup(locationInCluster.cluster, (cluster) => {
            if (cluster === locationInCluster.cluster) {
                const trackData = cluster.trackData.get(this.internalTrack.id);
                for (let i = locationInCluster.blockIndex + 1; i < trackData.blocks.length; i++) {
                    if (trackData.blocks[i].isKeyFrame) {
                        // We can simply take the next key frame in the cluster
                        return {
                            blockIndex: i,
                            correctBlockFound: true,
                        };
                    }
                }
            }
            else {
                const trackData = cluster.trackData.get(this.internalTrack.id);
                if (trackData && trackData.firstKeyFrameTimestamp !== null) {
                    const keyFrameIndex = trackData.blocks.findIndex(x => x.isKeyFrame);
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(keyFrameIndex !== -1); // There must be one
                    return {
                        blockIndex: keyFrameIndex,
                        correctBlockFound: true,
                    };
                }
            }
            return {
                blockIndex: -1,
                correctBlockFound: false,
            };
        }, -Infinity, // Use -Infinity as a search timestamp to avoid using the cues
        Infinity, options);
    }
    async fetchPacketInCluster(cluster, blockIndex, options) {
        if (blockIndex === -1) {
            return null;
        }
        const trackData = cluster.trackData.get(this.internalTrack.id);
        const block = trackData.blocks[blockIndex];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(block);
        // Perform lazy decoding if needed
        if (!block.decoded) {
            block.data = this.internalTrack.demuxer.decodeBlockData(this.internalTrack, block.data);
            block.decoded = true;
        }
        if (!block.postProcessed) {
            if (this.internalTrack.info?.codec === 'prores') {
                // For some reason, ProRes packets are stored in Matroska without the frame container atom. FFmpeg cites
                // the "Matroska spec" but the actual spec says nothing about this.
                const hasFrameContainer = block.data.length >= 8
                    && block.data[4] === 105 // 'i'
                    && block.data[5] === 99 // 'c'
                    && block.data[6] === 112 // 'p'
                    && block.data[7] === 102; // 'f'
                if (!hasFrameContainer) {
                    // Wrap the frame in a frame container
                    const newData = new Uint8Array(block.data.length + 8);
                    const newDataView = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .toDataView */ .Zc)(newData);
                    newDataView.setUint32(0, newData.length, false);
                    newData[4] = 105; // 'i'
                    newData[5] = 99; // 'c'
                    newData[6] = 112; // 'p'
                    newData[7] = 102; // 'f'
                    newData.set(block.data, 8);
                    block.data = newData;
                }
            }
            block.postProcessed = true;
        }
        const data = options.metadataOnly ? _packet_js__WEBPACK_IMPORTED_MODULE_6__/* .PLACEHOLDER_DATA */ .T : block.data;
        const { codecDelay, segment } = this.internalTrack;
        const timestamp = (block.timestamp - codecDelay) / segment.timestampFactor;
        const duration = block.duration / segment.timestampFactor;
        const sideData = {};
        if (block.mainAdditional && this.internalTrack.info?.type === 'video' && this.internalTrack.info.alphaMode) {
            sideData.alpha = options.metadataOnly ? _packet_js__WEBPACK_IMPORTED_MODULE_6__/* .PLACEHOLDER_DATA */ .T : block.mainAdditional;
            sideData.alphaByteLength = block.mainAdditional.byteLength;
        }
        const packet = new _packet_js__WEBPACK_IMPORTED_MODULE_6__/* .EncodedPacket */ .Z(data, block.isKeyFrame ? 'key' : 'delta', timestamp, duration, cluster.dataStartPos + blockIndex, block.data.byteLength, sideData);
        this.packetToClusterLocation.set(packet, { cluster, blockIndex });
        return packet;
    }
    /** Looks for a packet in the clusters while trying to load as few clusters as possible to retrieve it. */
    async performClusterLookup(
    // The cluster where we start looking
    startCluster, 
    // This function returns the best-matching block in a given cluster
    getMatchInCluster, 
    // The timestamp with which we can search the lookup table
    searchTimestamp, 
    // The timestamp for which we know the correct block will not come after it
    latestTimestamp, options, 
    // Whether the match must be a key frame, so that position cache entries without one can be skipped
    requireKeyFrame = false) {
        const { demuxer, segment, cuePoints, clusterPositionCache } = this.internalTrack;
        let bestCluster = null;
        let bestBlockIndex = -1;
        if (startCluster) {
            const { blockIndex, correctBlockFound } = getMatchInCluster(startCluster);
            if (correctBlockFound) {
                return this.fetchPacketInCluster(startCluster, blockIndex, options);
            }
            if (blockIndex !== -1) {
                bestCluster = startCluster;
                bestBlockIndex = blockIndex;
            }
        }
        // Search for a cue point; this way, we won't need to start searching from the start of the file
        // but can jump right into the correct cluster (or at least nearby).
        let cuePointIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .binarySearchLessOrEqual */ .eE)(cuePoints, searchTimestamp, x => x.time);
        // Also check the position cache. Clusters read during the lookup land after this index, so it stays valid.
        let positionCacheIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .binarySearchLessOrEqual */ .eE)(clusterPositionCache, searchTimestamp, x => x.startTimestamp);
        // The position for which we know the correct block will not come after it
        let stopPos = Infinity;
        while (true) {
            // Skip lookup entries pointing into clusters we've already scanned
            while (cuePointIndex !== -1 && cuePoints[cuePointIndex].clusterPosition >= stopPos) {
                cuePointIndex--;
            }
            while (positionCacheIndex !== -1
                && (clusterPositionCache[positionCacheIndex].elementStartPos >= stopPos
                    || (requireKeyFrame && !clusterPositionCache[positionCacheIndex].hasKeyFrame))) {
                positionCacheIndex--;
            }
            const lookupEntryPosition = Math.max(cuePoints[cuePointIndex]?.clusterPosition ?? 0, clusterPositionCache[positionCacheIndex]?.elementStartPos ?? 0) || null;
            let currentPos;
            let currentCluster = null;
            if (!startCluster) {
                currentPos = lookupEntryPosition ?? segment.clusterSeekStartPos;
            }
            else {
                if (lookupEntryPosition === null || startCluster.elementStartPos >= lookupEntryPosition) {
                    currentPos = startCluster.elementEndPos;
                    currentCluster = startCluster;
                }
                else {
                    // Use the lookup entry
                    currentPos = lookupEntryPosition;
                }
            }
            const scanStartPos = currentCluster ? currentCluster.elementStartPos : currentPos;
            while ((segment.elementEndPos === null || currentPos <= segment.elementEndPos - _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De)
                && currentPos < stopPos) {
                if (currentCluster) {
                    const trackData = currentCluster.trackData.get(this.internalTrack.id);
                    if (trackData && trackData.startTimestamp > latestTimestamp) {
                        // We're already past the upper bound, no need to keep searching
                        break;
                    }
                    currentCluster = null; // So we don't process it again next iteration
                }
                const summary = segment.clusterSummaries.get(currentPos);
                if (summary && !summary.trackIds.has(this.internalTrack.id)) {
                    // We've read this cluster before and know it has nothing for this track, so let's not read it again
                    currentPos = summary.elementEndPos;
                    continue;
                }
                // Load the header
                let slice = demuxer.reader.requestSliceRange(currentPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MIN_HEADER_SIZE */ .De, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .MAX_HEADER_SIZE */ .r1);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    break;
                const elementStartPos = currentPos;
                const elementHeader = (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .readElementHeader */ .ur)(slice);
                if (segment.elementEndPos === null && elementHeader && _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_0_EBML_IDS */ .i.includes(elementHeader.id)) {
                    // A new file or segment begins here, so we now know where this segment ends. The new segment is
                    // just ignored, since we're likely in a livestreamed file and thus only care about the first
                    // segment.
                    segment.elementEndPos = elementStartPos;
                    break;
                }
                if (!elementHeader
                    || (!_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_1_EBML_IDS */ .VE.includes(elementHeader.id) && elementHeader.id !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Void)) {
                    // There's an element here that shouldn't be here. Might be garbage. In this case, let's
                    // try and resync to the next valid element.
                    const nextPos = await (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .resync */ .nE)(demuxer.reader, elementStartPos + 1, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_1_EBML_IDS */ .VE, Math.min(segment.elementEndPos ?? Infinity, elementStartPos + MAX_RESYNC_LENGTH));
                    if (nextPos) {
                        currentPos = nextPos;
                        continue;
                    }
                    else {
                        break; // Resync failed
                    }
                }
                const id = elementHeader.id;
                let size = elementHeader.size;
                const dataStartPos = slice.filePos;
                if (id === _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cluster) {
                    currentCluster = await demuxer.readCluster(elementStartPos, segment);
                    // readCluster computes the proper size even if it's undefined in the header, so let's use that
                    // instead
                    size = currentCluster.elementEndPos - dataStartPos;
                    const { blockIndex, correctBlockFound } = getMatchInCluster(currentCluster);
                    if (correctBlockFound) {
                        return this.fetchPacketInCluster(currentCluster, blockIndex, options);
                    }
                    if (blockIndex !== -1) {
                        bestCluster = currentCluster;
                        bestBlockIndex = blockIndex;
                    }
                }
                if (size === undefined) {
                    // Undefined element size (can happen in livestreamed files). In this case, we need to do some
                    // searching to determine the actual size of the element.
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .assert */ .vA)(id !== _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .EBMLId */ .Cl.Cluster); // Undefined cluster sizes are fixed further up
                    // Search for the next element at level 0 or 1
                    const nextElementPos = await (0,_ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .searchForNextElementId */ .IQ)(demuxer.reader, dataStartPos, _ebml_js__WEBPACK_IMPORTED_MODULE_7__/* .LEVEL_0_AND_1_EBML_IDS */ .K9, segment.elementEndPos);
                    size = nextElementPos.pos - dataStartPos;
                }
                currentPos = dataStartPos + size;
            }
            if (lookupEntryPosition === null || (bestCluster && bestCluster.elementStartPos >= lookupEntryPosition)) {
                break;
            }
            // We found a lookup entry but no cluster from there on that satisfied the match. In this case, let's search
            // again from the lookup entry preceding the clusters we just scanned.
            //
            // Note that this doesn't only kick for faulty cue points but also for multi-track files where only one
            // track has cue points. Since we distribute the cue points to the track with none, they might not
            // accurately reflect where media can be found.
            stopPos = scanStartPos; // So we don't read the same clusters again
            startCluster = null;
        }
        if (bestCluster) {
            // If we finished looping but didn't find a perfect match, still return the best match we found
            return this.fetchPacketInCluster(bestCluster, bestBlockIndex, options);
        }
        return null;
    }
}
class MatroskaVideoTrackBacking extends MatroskaTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
        this.decoderConfigPromise = null;
    }
    getType() {
        return 'video';
    }
    getCodec() {
        return this.internalTrack.info.codec;
    }
    getCodedWidth() {
        return this.internalTrack.info.width;
    }
    getCodedHeight() {
        return this.internalTrack.info.height;
    }
    getSquarePixelWidth() {
        return this.internalTrack.info.squarePixelWidth;
    }
    getSquarePixelHeight() {
        return this.internalTrack.info.squarePixelHeight;
    }
    getTransformationMatrix() {
        const info = this.internalTrack.info;
        // Yaw and pitch are applied before roll
        const linear = (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .multiplyMatrices */ .ZG)((0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .scaleMatrix */ .U3)(info.horizontalScale, info.verticalScale), (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .rotationMatrix */ .o8)(info.rotation));
        return (0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .centeredTransformationMatrix */ .d8)(linear, info.width, info.height);
    }
    async getColorSpace() {
        const decoderConfig = await this.getDecoderConfig();
        if (!decoderConfig) {
            return this.internalTrack.info.colorSpace;
        }
        return {
            primaries: decoderConfig.colorSpace?.primaries,
            transfer: decoderConfig.colorSpace?.transfer,
            matrix: decoderConfig.colorSpace?.matrix,
            fullRange: decoderConfig.colorSpace?.fullRange,
        };
    }
    async canBeTransparent() {
        return this.internalTrack.info.alphaMode || (this.internalTrack.info.codec === 'prores' && (this.internalTrack.info.proresFormat === 'ap4h'
            || this.internalTrack.info.proresFormat === 'ap4x'));
    }
    async getDecoderConfig() {
        if (!this.internalTrack.info.codec) {
            return null;
        }
        return this.decoderConfigPromise ??= (async () => {
            const codecPrivate = this.internalTrack.codecPrivate;
            // CodecPrivate holds 4 bytes like those of the AV1CodecConfigurationRecord, optionally followed by OBUs
            // starting with the sequence header. Only that one has all the codec info, including the color.
            let av1CodecInfo = this.internalTrack.info.codec === 'av1' && codecPrivate
                ? (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractAv1CodecInfoFromPacket */ .UU)(codecPrivate.subarray(4))
                : null;
            let firstPacket = null;
            const needsPacketForAdditionalInfo = this.internalTrack.info.codec === 'vp9'
                || (this.internalTrack.info.codec === 'av1' && !av1CodecInfo)
                || this.internalTrack.info.codec === 'prores'
                // Packets are in Annex B format:
                || (this.internalTrack.info.codec === 'avc' && !this.internalTrack.info.codecDescription)
                // Packets are in Annex B format:
                || (this.internalTrack.info.codec === 'hevc' && !this.internalTrack.info.codecDescription);
            if (needsPacketForAdditionalInfo) {
                firstPacket = await this.getFirstPacket({});
            }
            if (this.internalTrack.info.codec === 'av1' && firstPacket) {
                av1CodecInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractAv1CodecInfoFromPacket */ .UU)(firstPacket.data);
            }
            const codecInfo = {
                width: this.internalTrack.info.width,
                height: this.internalTrack.info.height,
                codec: this.internalTrack.info.codec,
                codecDescription: this.internalTrack.info.codecDescription,
                colorSpace: this.internalTrack.info.colorSpace,
                avcType: 1, // We don't know better (or do we?) so just assume 'avc1'
                avcCodecInfo: this.internalTrack.info.codec === 'avc' && firstPacket
                    ? (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractAvcDecoderConfigurationRecord */ .fH)(firstPacket.data)
                    : null,
                hevcType: 'hev1', // Matroska doesn't promise that parameter sets stay out of the blocks
                hevcCodecInfo: this.internalTrack.info.codec === 'hevc' && firstPacket
                    ? (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractHevcDecoderConfigurationRecord */ .D5)(firstPacket.data)
                    : null,
                vp9CodecInfo: this.internalTrack.info.codec === 'vp9' && firstPacket
                    ? (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractVp9CodecInfoFromPacket */ .bs)(firstPacket.data)
                    : null,
                av1CodecInfo,
                proresCodecInfo: this.internalTrack.info.codec === 'prores' && firstPacket
                    ? (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractProresCodecInfoFromPacket */ .RU)(firstPacket.data)
                    : null,
                proresFormat: this.internalTrack.info.proresFormat,
            };
            if (!(0,_misc_js__WEBPACK_IMPORTED_MODULE_5__/* .colorSpaceIsComplete */ .HV)(this.internalTrack.info.colorSpace)) {
                const colorSpace = (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractColorSpace */ .LD)(codecInfo);
                // Fill the missing values
                this.internalTrack.info.colorSpace.primaries ??= colorSpace.primaries;
                this.internalTrack.info.colorSpace.transfer ??= colorSpace.transfer;
                this.internalTrack.info.colorSpace.matrix ??= colorSpace.matrix;
                this.internalTrack.info.colorSpace.fullRange ??= colorSpace.fullRange;
            }
            const config = {
                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractVideoCodecString */ .QP)(codecInfo),
                codedWidth: this.internalTrack.info.width,
                codedHeight: this.internalTrack.info.height,
                description: this.internalTrack.info.codecDescription ?? undefined,
                colorSpace: this.internalTrack.info.colorSpace,
            };
            if (this.internalTrack.info.width !== this.internalTrack.info.squarePixelWidth
                || this.internalTrack.info.height !== this.internalTrack.info.squarePixelHeight) {
                config.displayAspectWidth = this.internalTrack.info.squarePixelWidth;
                config.displayAspectHeight = this.internalTrack.info.squarePixelHeight;
            }
            return config;
        })();
    }
}
class MatroskaAudioTrackBacking extends MatroskaTrackBacking {
    constructor(internalTrack) {
        super(internalTrack);
        this.decoderConfigPromise = null;
    }
    getType() {
        return 'audio';
    }
    getCodec() {
        return this.internalTrack.info.codec;
    }
    getNumberOfChannels() {
        return this.internalTrack.info.numberOfChannels;
    }
    getSampleRate() {
        return this.internalTrack.info.sampleRate;
    }
    async getDecoderConfig() {
        if (!this.internalTrack.info.codec) {
            return null;
        }
        return this.decoderConfigPromise ??= (async () => {
            if (this.internalTrack.info.codec === 'dts' && !this.internalTrack.info.dtsFormat) {
                // Gotta check the packet to determine the DTS variant
                const firstPacket = await this.getFirstPacket({});
                this.internalTrack.info.dtsFormat = firstPacket && (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_0__/* .extractDtsFourCcFromPacket */ .n$)(firstPacket.data);
            }
            return {
                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_1__/* .extractAudioCodecString */ .X0)({
                    codec: this.internalTrack.info.codec,
                    codecDescription: this.internalTrack.info.codecDescription,
                    aacCodecInfo: this.internalTrack.info.aacCodecInfo,
                    dtsFormat: this.internalTrack.info.dtsFormat,
                }),
                numberOfChannels: this.internalTrack.info.numberOfChannels,
                sampleRate: this.internalTrack.info.sampleRate,
                description: this.internalTrack.info.codecDescription ?? undefined,
            };
        })();
    }
}


/***/ },

/***/ 1614
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   V: () => (/* binding */ buildMatroskaMimeType)
/* harmony export */ });
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
const buildMatroskaMimeType = (info) => {
    const base = info.hasVideo
        ? 'video/'
        : info.hasAudio
            ? 'audio/'
            : 'application/';
    let string = base + (info.isWebM ? 'webm' : 'x-matroska');
    if (info.codecStrings.length > 0) {
        const uniqueCodecMimeTypes = [...new Set(info.codecStrings.filter(Boolean))];
        string += `; codecs="${uniqueCodecMimeTypes.join(', ')}"`;
    }
    return string;
};


/***/ },

/***/ 9670
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   l: () => (/* binding */ Mp3Demuxer)
/* harmony export */ });
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(4020);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5098);
/* harmony import */ var _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(3226);
/* harmony import */ var _id3_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(3794);
/* harmony import */ var _mp3_reader_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(4291);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(2641);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */









const APE_TAG_FOOTER_SIZE = 32;
class Mp3Demuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_0__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.metadataPromise = null;
        this.firstFrameHeader = null;
        this.firstFrameHeaderPos = null;
        this.xingFrameHeader = null;
        this.xingFrameHeaderPos = null;
        this.loadedSamples = []; // All samples from the start of the file to lastLoadedPos
        this.metadataTags = null;
        this.xingData = null;
        this.trackBackings = [];
        this.readingMutex = new _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .AsyncMutex */ .aD();
        this.lastSampleLoaded = false;
        this.lastLoadedPos = 0;
        this.nextTimestampInSamples = 0;
        this.primingDelay = 0;
        this.reader = input._reader;
    }
    async readMetadata() {
        return this.metadataPromise ??= (async () => {
            // Keep loading until we find the first frame header
            while (!this.firstFrameHeader && !this.lastSampleLoaded) {
                await this.advanceReader();
            }
            if (!this.firstFrameHeader && this.xingFrameHeader) {
                // The file consists of nothing but a Xing frame, so it holds no audio data - but that frame still
                // tells us everything about the track
                this.firstFrameHeader = this.xingFrameHeader;
                this.firstFrameHeaderPos = this.xingFrameHeaderPos;
            }
            if (!this.firstFrameHeader) {
                throw new Error('No valid MP3 frame found.');
            }
            this.trackBackings = [new Mp3AudioTrackBacking(this)];
        })();
    }
    async advanceReader() {
        let result;
        if (this.lastLoadedPos === 0) {
            // Start at the first confirmed frame, not at a false sync word in junk before it
            const startPos = await (0,_id3_js__WEBPACK_IMPORTED_MODULE_5__/* .skipId3V2Tags */ .Rg)(this.reader, 0);
            result = await (0,_mp3_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readConfirmedMp3FrameHeader */ .A)(this.reader, startPos, 4096, null);
        }
        else {
            // The next frame starts where the previous one ended (or a byte earlier, in case it was a byte too short)
            result = await (0,_mp3_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readNextMp3FrameHeader */ .W)(this.reader, this.lastLoadedPos, this.lastLoadedPos + 2, this.firstFrameHeader);
            if (!result) {
                if (this.firstFrameHeader) {
                    // If that's because the frame there has a different sample rate, the stream ends here, since a
                    // track can only have one sample rate
                    let slice = this.reader.requestSlice(this.lastLoadedPos, _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .MP3_FRAME_HEADER_SIZE */ .D_ + 1);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                        slice = await slice;
                    if (slice) {
                        for (let i = 0; i < 2; i++) {
                            slice.filePos = this.lastLoadedPos + i;
                            const { header } = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .readMp3FrameHeader */ .P8)((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice), null);
                            if (header && header.sampleRate !== this.firstFrameHeader.sampleRate) {
                                _logging_js__WEBPACK_IMPORTED_MODULE_7__/* .Logging */ .y._warn(`The sample rate changes mid-stream (from ${this.firstFrameHeader.sampleRate} Hz to`
                                    + ` ${header.sampleRate} Hz), which isn't properly supported or handled by`
                                    + ` Mediabunny.`);
                                this.lastSampleLoaded = true;
                                return;
                            }
                        }
                    }
                }
                // Something else follows, so let's resync on the next confirmed frame of the stream
                const startPos = await (0,_id3_js__WEBPACK_IMPORTED_MODULE_5__/* .skipId3V2Tags */ .Rg)(this.reader, this.lastLoadedPos + 1);
                result = await (0,_mp3_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readConfirmedMp3FrameHeader */ .A)(this.reader, startPos, 2 ** 16, this.firstFrameHeader);
            }
        }
        if (!result) {
            this.lastSampleLoaded = true;
            return;
        }
        const header = result.header;
        this.lastLoadedPos = result.startPos + header.totalSize - 1; // -1 in case the frame is 1 byte too short
        // Header frames are checked for on every frame, not just the first, since concatenated MP3 files can have them
        // mid-stream too
        const xingOffset = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .getXingOffset */ .EZ)(header.mpegVersionId, header.channel);
        let slice = this.reader.requestSlice(result.startPos + xingOffset, 4);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
            slice = await slice;
        if (slice) {
            const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(slice);
            const isXing = word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XING */ .hY || word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .INFO */ .rD;
            if (isXing) {
                // There's no actual audio data in this frame, so let's skip it
                if (!this.xingFrameHeader) {
                    this.xingFrameHeader = header;
                    this.xingFrameHeaderPos = result.startPos;
                }
                if (!this.xingData) {
                    let xingDataSlice = this.reader.requestSlice(result.startPos + xingOffset + 4, 8);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(xingDataSlice))
                        xingDataSlice = await xingDataSlice;
                    if (xingDataSlice) {
                        const xingData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(xingDataSlice, 8);
                        const view = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .toDataView */ .Zc)(xingData);
                        const flags = view.getUint32(0, false);
                        this.xingData = {
                            // LAME and FFmpeg write the same header with 'Info' in place of 'Xing' for CBR streams
                            isVbr: word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XING */ .hY,
                            frameCount: (flags & _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XingFlags */ .MJ.FrameCount)
                                ? view.getUint32(4, false)
                                : null,
                        };
                        const lameOffset = result.startPos + xingOffset + 8
                            + ((flags & _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XingFlags */ .MJ.FrameCount) ? 4 : 0)
                            + ((flags & _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XingFlags */ .MJ.FileSize) ? 4 : 0)
                            + ((flags & _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XingFlags */ .MJ.Toc) ? 100 : 0)
                            + ((flags & _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .XingFlags */ .MJ.Quality) ? 4 : 0);
                        if (!this.firstFrameHeader && lameOffset + 24 <= result.startPos + header.totalSize) {
                            let lameSlice = this.reader.requestSlice(lameOffset, 24);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(lameSlice))
                                lameSlice = await lameSlice;
                            if (lameSlice) {
                                const lame = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(lameSlice, 24);
                                const encoder = String.fromCharCode(...lame.subarray(0, 4));
                                if (encoder === 'LAME' || encoder === 'Lavf' || encoder === 'Lavc') {
                                    this.primingDelay = (lame[21] << 4 | lame[22] >> 4) + _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .MP3_DECODER_DELAY */ .sm;
                                    this.nextTimestampInSamples = -this.primingDelay;
                                }
                            }
                        }
                    }
                }
                return;
            }
        }
        // Fraunhofer's Layer III encoder writes a VBRI header instead, which always sits 32 bytes past the frame header
        let vbriSlice = header.layer === 1
            ? this.reader.requestSlice(result.startPos + _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .MP3_FRAME_HEADER_SIZE */ .D_ + 32, 18)
            : null;
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(vbriSlice))
            vbriSlice = await vbriSlice;
        if (vbriSlice) {
            const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(vbriSlice);
            const version = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU16Be */ .mH)(vbriSlice);
            if (word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .VBRI */ .mo && version === 1) {
                // Just like with Xing, there's no actual audio data in this frame
                if (!this.xingFrameHeader) {
                    this.xingFrameHeader = header;
                    this.xingFrameHeaderPos = result.startPos;
                }
                if (!this.xingData) {
                    vbriSlice.skip(8); // Delay, quality and byte count
                    const frameCount = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Be */ .cN)(vbriSlice);
                    this.xingData = {
                        isVbr: true,
                        frameCount,
                    };
                }
                return;
            }
        }
        if (!this.firstFrameHeader) {
            this.firstFrameHeader = header;
            this.firstFrameHeaderPos = result.startPos;
        }
        const sampleDuration = header.audioSamplesInFrame / this.firstFrameHeader.sampleRate;
        const sample = {
            timestamp: this.nextTimestampInSamples / this.firstFrameHeader.sampleRate,
            duration: sampleDuration,
            dataStart: result.startPos,
            dataSize: header.totalSize,
        };
        this.loadedSamples.push(sample);
        this.nextTimestampInSamples += header.audioSamplesInFrame;
        return;
    }
    async getMimeType() {
        return 'audio/mpeg';
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.trackBackings;
    }
    async getMetadataTags() {
        const release = await this.readingMutex.acquire();
        try {
            await this.readMetadata();
            if (this.metadataTags) {
                return this.metadataTags;
            }
            this.metadataTags = {};
            let currentPos = 0;
            let id3V2HeaderFound = false;
            while (true) {
                let headerSlice = this.reader.requestSlice(currentPos, _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V2_HEADER_SIZE */ .sY);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(headerSlice))
                    headerSlice = await headerSlice;
                if (!headerSlice)
                    break;
                const id3V2Header = (0,_id3_js__WEBPACK_IMPORTED_MODULE_5__/* .readId3V2Header */ .IX)(headerSlice);
                if (!id3V2Header) {
                    break;
                }
                id3V2HeaderFound = true;
                let contentSlice = this.reader.requestSlice(headerSlice.filePos, id3V2Header.size);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(contentSlice))
                    contentSlice = await contentSlice;
                if (!contentSlice)
                    break;
                (0,_id3_js__WEBPACK_IMPORTED_MODULE_5__/* .parseId3V2Tag */ .cG)(contentSlice, id3V2Header, this.metadataTags);
                currentPos = headerSlice.filePos + id3V2Header.size;
            }
            if (!id3V2HeaderFound && this.reader.fileSize !== null && this.reader.fileSize >= _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU) {
                // Try reading an ID3v1 tag at the end of the file
                let slice = this.reader.requestSlice(this.reader.fileSize - _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU, _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(slice);
                const tag = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 3);
                if (tag === 'TAG') {
                    (0,_id3_js__WEBPACK_IMPORTED_MODULE_5__/* .parseId3V1Tag */ .p_)(slice, this.metadataTags);
                }
            }
            return this.metadataTags;
        }
        finally {
            release();
        }
    }
}
class Mp3AudioTrackBacking {
    constructor(demuxer) {
        this.demuxer = demuxer;
    }
    getType() {
        return 'audio';
    }
    getNumber() {
        return 1;
    }
    getTimeResolution() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return this.demuxer.firstFrameHeader.sampleRate;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        const demuxer = this.demuxer;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(demuxer.firstFrameHeader !== null);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(demuxer.firstFrameHeaderPos !== null);
        if (demuxer.xingData && demuxer.xingData.frameCount !== null) {
            return (demuxer.xingData.frameCount * demuxer.firstFrameHeader.audioSamplesInFrame - demuxer.primingDelay) / demuxer.firstFrameHeader.sampleRate;
        }
        else if (!demuxer.xingData?.isVbr) {
            // Not tagged as VBR, assuming CBR
            if (demuxer.reader.fileSize !== null) {
                // Tags trailing the audio data mustn't count toward it
                let audioEndPos = demuxer.reader.fileSize;
                if (audioEndPos - demuxer.firstFrameHeaderPos >= _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU) {
                    let slice = demuxer.reader.requestSlice(audioEndPos - _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU, 3);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                        slice = await slice;
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(slice);
                    if ((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 3) === 'TAG') {
                        audioEndPos -= _id3_js__WEBPACK_IMPORTED_MODULE_5__/* .ID3_V1_TAG_SIZE */ .aU;
                    }
                }
                // APEv2 tags sit before any ID3v1 tag
                if (audioEndPos - demuxer.firstFrameHeaderPos >= APE_TAG_FOOTER_SIZE) {
                    let slice = demuxer.reader.requestSlice(audioEndPos - APE_TAG_FOOTER_SIZE, APE_TAG_FOOTER_SIZE);
                    if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                        slice = await slice;
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(slice);
                    if ((0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readAscii */ .IT)(slice, 8) === 'APETAGEX') {
                        slice.skip(4); // Version
                        const tagSize = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Le */ .aJ)(slice); // Includes the footer, but not the header
                        slice.skip(4); // Item count
                        const flags = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readU32Le */ .aJ)(slice);
                        const hasHeader = (flags & (1 << 31)) !== 0;
                        audioEndPos -= tagSize + (hasHeader ? APE_TAG_FOOTER_SIZE : 0);
                        if (audioEndPos < demuxer.firstFrameHeaderPos) {
                            throw new Error('Invalid APE tag size.');
                        }
                    }
                }
                const averageFrameSize = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .computeAverageMp3FrameSize */ .hD)(demuxer.firstFrameHeader.lowSamplingFrequency, demuxer.firstFrameHeader.layer, demuxer.firstFrameHeader.bitrate, demuxer.firstFrameHeader.sampleRate);
                const frameCount = (audioEndPos - demuxer.firstFrameHeaderPos) / averageFrameSize;
                return (Math.round(frameCount) * demuxer.firstFrameHeader.audioSamplesInFrame - demuxer.primingDelay) / demuxer.firstFrameHeader.sampleRate;
            }
        }
        return null;
    }
    async getLiveRefreshInterval() {
        return null;
    }
    getName() {
        return null;
    }
    getLanguageCode() {
        return _misc_js__WEBPACK_IMPORTED_MODULE_2__/* .UNDETERMINED_LANGUAGE */ .IR;
    }
    getCodec() {
        return 'mp3';
    }
    getInternalCodecId() {
        return null;
    }
    getNumberOfChannels() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .getMp3ChannelCount */ .fX)(this.demuxer.firstFrameHeader.channel);
    }
    getSampleRate() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return this.demuxer.firstFrameHeader.sampleRate;
    }
    getDisposition() {
        return {
            ..._metadata_js__WEBPACK_IMPORTED_MODULE_1__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
        };
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .assert */ .vA)(this.demuxer.firstFrameHeader);
        return {
            codec: 'mp3',
            numberOfChannels: (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .getMp3ChannelCount */ .fX)(this.demuxer.firstFrameHeader.channel),
            sampleRate: this.demuxer.firstFrameHeader.sampleRate,
        };
    }
    async getPacketAtIndex(sampleIndex, options) {
        if (sampleIndex === -1) {
            return null;
        }
        const rawSample = this.demuxer.loadedSamples[sampleIndex];
        if (!rawSample) {
            return null;
        }
        let data;
        if (options.metadataOnly) {
            data = _packet_js__WEBPACK_IMPORTED_MODULE_3__/* .PLACEHOLDER_DATA */ .T;
        }
        else {
            let slice = this.demuxer.reader.requestSlice(rawSample.dataStart, rawSample.dataSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            if (!slice) {
                return null; // Data didn't fit into the rest of the file
            }
            data = (0,_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readBytes */ .io)(slice, rawSample.dataSize);
        }
        return new _packet_js__WEBPACK_IMPORTED_MODULE_3__/* .EncodedPacket */ .Z(data, 'key', rawSample.timestamp, rawSample.duration, sampleIndex, rawSample.dataSize);
    }
    getFirstPacket(options) {
        return this.getPacketAtIndex(0, options);
    }
    async getNextPacket(packet, options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const sampleIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .binarySearchExact */ .pl)(this.demuxer.loadedSamples, packet.timestamp, x => x.timestamp);
            if (sampleIndex === -1) {
                throw new Error('Packet was not created from this track.');
            }
            const nextIndex = sampleIndex + 1;
            // Ensure the next sample exists
            while (nextIndex >= this.demuxer.loadedSamples.length
                && !this.demuxer.lastSampleLoaded) {
                await this.demuxer.advanceReader();
            }
            return this.getPacketAtIndex(nextIndex, options);
        }
        finally {
            release();
        }
    }
    async getPacket(timestamp, options) {
        const release = await this.demuxer.readingMutex.acquire();
        try {
            const sampleRate = this.getSampleRate();
            const snappedTimestamp = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .roundIfAlmostInteger */ .aI)(timestamp * sampleRate) / sampleRate;
            while (true) {
                const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .binarySearchLessOrEqual */ .eE)(this.demuxer.loadedSamples, snappedTimestamp, x => x.timestamp);
                if (index === -1 && this.demuxer.loadedSamples.length > 0) {
                    // We're before the first sample
                    return null;
                }
                if (this.demuxer.lastSampleLoaded) {
                    // All data is loaded, return what we found
                    return this.getPacketAtIndex(index, options);
                }
                if (index >= 0 && index + 1 < this.demuxer.loadedSamples.length) {
                    // The next packet also exists, we're done
                    return this.getPacketAtIndex(index, options);
                }
                // Otherwise, keep loading data
                await this.demuxer.advanceReader();
            }
        }
        finally {
            release();
        }
    }
    getKeyPacket(timestamp, options) {
        return this.getPacket(timestamp, options);
    }
    getNextKeyPacket(packet, options) {
        return this.getNextPacket(packet, options);
    }
}


/***/ },

/***/ 4291
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   A: () => (/* binding */ readConfirmedMp3FrameHeader),
/* harmony export */   W: () => (/* binding */ readNextMp3FrameHeader)
/* harmony export */ });
/* harmony import */ var _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(3226);
/* harmony import */ var _id3_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(3794);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2106);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5305);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */




const readConfirmedMp3FrameHeader = async (reader, startPos, searchLength, ref) => {
    let currentPos = startPos;
    // Loop because the first frame we find may not actually be a frame (it's confirmed with what follows it)
    while (true) {
        const result = await readNextMp3FrameHeader(reader, currentPos, startPos + searchLength, ref);
        if (!result) {
            return null;
        }
        const { header } = result;
        const xingOffset = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .getXingOffset */ .EZ)(header.mpegVersionId, header.channel);
        let xingSlice = reader.requestSlice(result.startPos + xingOffset, 4);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(xingSlice))
            xingSlice = await xingSlice;
        if (xingSlice) {
            const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readU32Be */ .cN)(xingSlice);
            if (word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .XING */ .hY || word === _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .INFO */ .rD) {
                return result;
            }
        }
        const frameEndPos = result.startPos + header.totalSize;
        if (frameEndPos === reader.fileSize) {
            // The frame ends the file
            return result;
        }
        if (frameEndPos + _id3_js__WEBPACK_IMPORTED_MODULE_1__/* .ID3_V1_TAG_SIZE */ .aU === reader.fileSize) {
            // The frame is followed by nothing but an ID3v1 tag
            let tagSlice = reader.requestSlice(frameEndPos, 3);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(tagSlice))
                tagSlice = await tagSlice;
            if (tagSlice && (0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readAscii */ .IT)(tagSlice, 3) === 'TAG') {
                return result;
            }
        }
        const nextResult = await readNextMp3FrameHeader(reader, frameEndPos, frameEndPos + _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .MP3_FRAME_HEADER_SIZE */ .D_);
        if (nextResult
            && nextResult.header.channel === header.channel
            && nextResult.header.sampleRate === header.sampleRate) {
            return result;
        }
        currentPos = result.startPos + 1;
    }
};
const readNextMp3FrameHeader = async (reader, startPos, until, ref = null) => {
    const CHUNK_SIZE = 2 ** 16; // So we don't need to grab thousands of slices
    let currentPos = startPos;
    while (until === null || currentPos < until) {
        const maxLength = until !== null
            ? Math.min(CHUNK_SIZE, until - currentPos)
            : CHUNK_SIZE;
        let slice = reader.requestSliceRange(currentPos, _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .MP3_FRAME_HEADER_SIZE */ .D_, maxLength);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .isThenable */ .Qg)(slice))
            slice = await slice;
        if (!slice || slice.length < _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .MP3_FRAME_HEADER_SIZE */ .D_)
            break;
        while (slice.remainingLength >= _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .MP3_FRAME_HEADER_SIZE */ .D_) {
            const posBeforeRead = slice.filePos;
            const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_3__/* .readU32Be */ .cN)(slice);
            const remainingBytes = reader.fileSize !== null
                ? reader.fileSize - currentPos
                : null;
            const result = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .readMp3FrameHeader */ .P8)(word, remainingBytes);
            if (result.header
                && (!ref || (
                // This condition helps us recover malformed streams
                // https://stackoverflow.com/a/20884944
                result.header.sampleRate === ref.sampleRate
                    && result.header.mpegVersionId === ref.mpegVersionId
                    && result.header.layer === ref.layer
                    && (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .getMp3ChannelCount */ .fX)(result.header.channel) === (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .getMp3ChannelCount */ .fX)(ref.channel)))) {
                return { header: result.header, startPos: currentPos };
            }
            slice.filePos = posBeforeRead + result.bytesAdvanced;
            currentPos = slice.filePos;
        }
    }
    return null;
};


/***/ },

/***/ 3426
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   f: () => (/* binding */ MpegTsDemuxer)
/* harmony export */ });
/* harmony import */ var _adts_adts_demuxer_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2900);
/* harmony import */ var _adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(8185);
/* harmony import */ var _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6713);
/* harmony import */ var _codec_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(4998);
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(9695);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(4020);
/* harmony import */ var _logging_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(2641);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(2106);
/* harmony import */ var _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__ = __webpack_require__(3226);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_10__ = __webpack_require__(5098);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_11__ = __webpack_require__(5305);
/* harmony import */ var _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__ = __webpack_require__(6760);
/* harmony import */ var _shared_ac3_misc_js__WEBPACK_IMPORTED_MODULE_13__ = __webpack_require__(5019);
/* harmony import */ var _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__ = __webpack_require__(8136);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */















// Resources:
// ISO/IEC 13818-1
const MISSING_PTS_ERROR_MESSAGE = 'PES packet is missing PTS where it was expected. PES packets without PTS are not'
    + ' currently supported. If you think this file should be supported, please report it.';
const REGISTRATION_DESCRIPTOR_TAG = 0x05;
// The 'HDMV' and 'HDPR' format identifiers, which mark a program as Blu-ray-derived
const HDMV_FORMAT_IDENTIFIER = 0x48444d56;
const HDPR_FORMAT_IDENTIFIER = 0x48445052;
// 'DTS1', 'DTS2' and 'DTS3' all share this prefix
const DTS_FORMAT_IDENTIFIER_PREFIX = 0x44545300;
// Stream types that only mean DTS within a Blu-ray-derived program
const BLU_RAY_DTS_STREAM_TYPES = new Set([
    133 /* MpegTsStreamType.BLU_RAY_DTS_HD */,
    134 /* MpegTsStreamType.BLU_RAY_DTS_HD_MASTER */,
    162 /* MpegTsStreamType.BLU_RAY_DTS_EXPRESS_SECONDARY */,
]);
// Remember them so the warning doesn't get spammed
const ignoredStreamTypes = new Set();
class MpegTsDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_5__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.metadataPromise = null;
        this.elementaryStreams = [];
        this.trackBackingEntries = [];
        this.packetOffset = 0;
        this.packetStride = -1;
        this.sectionEndPositions = [];
        this.seekChunkSize = 5 * 1024 * 1024; // 5 MiB, picked because most HLS segments are below this size
        this.minReferencePointByteDistance = -1;
        this.timestampWrapInfo = null;
        this.reader = input._reader;
    }
    async readMetadata() {
        return this.metadataPromise ??= (async () => {
            const lengthToCheck = _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT + 16 + 1;
            let startingSlice = this.reader.requestSlice(0, lengthToCheck);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(startingSlice))
                startingSlice = await startingSlice;
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(startingSlice);
            const startingBytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readBytes */ .io)(startingSlice, lengthToCheck);
            if (startingBytes[0] === 0x47 && startingBytes[_mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT] === 0x47) {
                // Regular MPEG-TS
                this.packetOffset = 0;
                this.packetStride = _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT;
            }
            else if (startingBytes[0] === 0x47 && startingBytes[_mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT + 16] === 0x47) {
                // MPEG-TS with Forward Error Correction
                this.packetOffset = 0;
                this.packetStride = _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT + 16;
            }
            else if (startingBytes[4] === 0x47 && startingBytes[4 + _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT + 4] === 0x47) {
                // MPEG-2-TS (DVHS)
                this.packetOffset = 4;
                this.packetStride = _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT + 4;
            }
            else {
                throw new Error('Unreachable.');
            }
            const MIN_REFERENCE_POINT_PACKET_DISTANCE = 256;
            this.minReferencePointByteDistance = MIN_REFERENCE_POINT_PACKET_DISTANCE * this.packetStride;
            let currentPos = this.packetOffset;
            let programMapPid = null;
            // Some files contain these multiple times, but we only care about their first appearance
            let hasProgramAssociationTable = false;
            let hasProgramMap = false;
            while (true) {
                const packetHeader = await this.readPacketHeader(currentPos);
                if (!packetHeader) {
                    break;
                }
                if (packetHeader.payloadUnitStartIndicator === 0) {
                    // Not the start of a section
                    currentPos += this.packetStride;
                    continue;
                }
                if (hasProgramMap
                    && !this.elementaryStreams.some(x => x.pid === packetHeader.pid && !x.initialized)) {
                    // Don't care about this PID (anymore)
                    currentPos += this.packetStride;
                    continue;
                }
                const isElementaryStreamPid = this.elementaryStreams.some(x => x.pid === packetHeader.pid);
                const section = await this.readSection(currentPos, !isElementaryStreamPid, !hasProgramMap);
                if (!section) {
                    break;
                }
                const BITS_IN_CRC_32 = 32; // Duh
                // Some streams don't contain a PAT for some reason, so as long as we haven't seen one, we must do some
                // guesswork to figure out where the PMT is. Either way, the PMT PID may also carry private sections, so
                // the table ID tells us it's the PMT.
                let isProgramMap = false;
                if (!hasProgramMap
                    && section.pid !== 0
                    && (programMapPid === null || section.pid === programMapPid)) {
                    const isPesPacket = section.payload[0] === 0x00 && section.payload[1] === 0x00 && section.payload[2] === 0x01;
                    if (!isPesPacket) {
                        // Assume it's a PSI
                        const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(section.payload);
                        const pointerField = bitstream.readAlignedByte();
                        bitstream.skipBits(8 * pointerField);
                        const tableId = bitstream.readBits(8);
                        isProgramMap = tableId === 0x02; // 0x02 == TS_program_map_section
                    }
                }
                if (section.pid === 0 && !hasProgramAssociationTable) {
                    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(section.payload);
                    const pointerField = bitstream.readAlignedByte();
                    bitstream.skipBits(8 * pointerField);
                    bitstream.skipBits(14);
                    const sectionLength = bitstream.readBits(10);
                    const sectionEndPos = bitstream.pos + 8 * sectionLength;
                    bitstream.skipBits(40);
                    while (sectionEndPos - bitstream.pos > BITS_IN_CRC_32) {
                        const programNumber = bitstream.readBits(16);
                        bitstream.skipBits(3); // Reserved
                        const id = bitstream.readBits(13);
                        if (programNumber !== 0) {
                            if (programMapPid !== null) {
                                throw new Error('Only files with a single program are supported.');
                            }
                            else {
                                programMapPid = id;
                            }
                        }
                    }
                    if (programMapPid === null) {
                        throw new Error('Program Association Table must link to a Program Map Table.');
                    }
                    hasProgramAssociationTable = true;
                }
                else if (isProgramMap) {
                    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(section.payload);
                    const pointerField = bitstream.readAlignedByte();
                    bitstream.skipBits(8 * pointerField);
                    bitstream.skipBits(12);
                    const sectionLength = bitstream.readBits(12);
                    const sectionEndPos = bitstream.pos + 8 * sectionLength;
                    bitstream.skipBits(43);
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    const pcrPid = bitstream.readBits(13);
                    bitstream.skipBits(6);
                    // "The remaining 10 bits specify the number of bytes of the descriptors immediately following the
                    // program_info_length field"
                    const programInfoLength = bitstream.readBits(10);
                    // A few stream types only mean what Blu-ray says they mean, and the program's registration
                    // descriptor is what tells us we're looking at a Blu-ray-derived stream.
                    const programInfoEndPos = bitstream.pos + 8 * programInfoLength;
                    let isBluRayProgram = false;
                    while (bitstream.pos < programInfoEndPos) {
                        const descriptorTag = bitstream.readBits(8);
                        const descriptorLength = bitstream.readBits(8);
                        const descriptorEndPos = bitstream.pos + 8 * descriptorLength;
                        if (descriptorTag === REGISTRATION_DESCRIPTOR_TAG && descriptorLength >= 4) {
                            const formatIdentifier = bitstream.readBits(32);
                            isBluRayProgram ||= formatIdentifier === HDMV_FORMAT_IDENTIFIER
                                || formatIdentifier === HDPR_FORMAT_IDENTIFIER;
                        }
                        bitstream.pos = descriptorEndPos;
                    }
                    bitstream.pos = programInfoEndPos;
                    while (sectionEndPos - bitstream.pos > BITS_IN_CRC_32) {
                        const streamType = bitstream.readBits(8);
                        bitstream.skipBits(3);
                        const elementaryPid = bitstream.readBits(13);
                        bitstream.skipBits(6);
                        const esInfoLength = bitstream.readBits(10);
                        // Check ES descriptors to detect AC-3/E-AC-3/DTS in System B
                        const esInfoEndPos = bitstream.pos + 8 * esInfoLength;
                        let hasAc3Descriptor = false;
                        let hasEac3Descriptor = false;
                        let hasDtsDescriptor = false;
                        while (bitstream.pos < esInfoEndPos) {
                            const descriptorTag = bitstream.readBits(8);
                            const descriptorLength = bitstream.readBits(8);
                            const descriptorEndPos = bitstream.pos + 8 * descriptorLength;
                            if (descriptorTag === 0x6a) {
                                hasAc3Descriptor = true;
                            }
                            else if (descriptorTag === 0x7a || descriptorTag === 0xcc) {
                                hasEac3Descriptor = true;
                            }
                            else if (descriptorTag === 0x7b) {
                                hasDtsDescriptor = true;
                            }
                            else if (descriptorTag === REGISTRATION_DESCRIPTOR_TAG && descriptorLength >= 4) {
                                // DTS uses 'DTS1', 'DTS2' and 'DTS3' to also signal the stream's frame size,
                                // which we work out from the bitstream anyway
                                const formatIdentifier = bitstream.readBits(32);
                                hasDtsDescriptor ||= (formatIdentifier & 0xffffff00) === DTS_FORMAT_IDENTIFIER_PREFIX;
                            }
                            bitstream.pos = descriptorEndPos;
                        }
                        let info = null;
                        // Blu-ray has its own stream types for the DTS extensions
                        const effectiveStreamType = isBluRayProgram && BLU_RAY_DTS_STREAM_TYPES.has(streamType)
                            ? 130 /* MpegTsStreamType.DTS */
                            : streamType;
                        switch (effectiveStreamType) {
                            case 27 /* MpegTsStreamType.AVC */:
                            case 36 /* MpegTsStreamType.HEVC */:
                                {
                                    const codec = streamType === 27 /* MpegTsStreamType.AVC */ ? 'avc' : 'hevc';
                                    info = {
                                        type: 'video',
                                        codec,
                                        decoderConfig: null,
                                        avcCodecInfo: null,
                                        hevcCodecInfo: null,
                                        colorSpace: {
                                            primaries: null,
                                            transfer: null,
                                            matrix: null,
                                            fullRange: null,
                                        },
                                        width: -1,
                                        height: -1,
                                        squarePixelWidth: -1,
                                        squarePixelHeight: -1,
                                        reorderSize: -1,
                                    };
                                }
                                ;
                                break;
                            case 3 /* MpegTsStreamType.MP3_MPEG1 */:
                            case 4 /* MpegTsStreamType.MP3_MPEG2 */:
                            case 15 /* MpegTsStreamType.AAC */:
                            case 129 /* MpegTsStreamType.AC3_SYSTEM_A */:
                            case 135 /* MpegTsStreamType.EAC3_SYSTEM_A */:
                            case 130 /* MpegTsStreamType.DTS */:
                            case 138 /* MpegTsStreamType.DTS_ATSC */:
                                {
                                    let codec;
                                    if (effectiveStreamType === 3 /* MpegTsStreamType.MP3_MPEG1 */
                                        || effectiveStreamType === 4 /* MpegTsStreamType.MP3_MPEG2 */) {
                                        codec = 'mp3';
                                    }
                                    else if (effectiveStreamType === 15 /* MpegTsStreamType.AAC */) {
                                        codec = 'aac';
                                    }
                                    else if (effectiveStreamType === 129 /* MpegTsStreamType.AC3_SYSTEM_A */) {
                                        codec = 'ac3';
                                    }
                                    else if (effectiveStreamType === 135 /* MpegTsStreamType.EAC3_SYSTEM_A */) {
                                        codec = 'eac3';
                                    }
                                    else {
                                        codec = 'dts';
                                    }
                                    info = {
                                        type: 'audio',
                                        codec,
                                        decoderConfig: null,
                                        aacCodecInfo: null,
                                        dtsFormat: null,
                                        numberOfChannels: -1,
                                        sampleRate: -1,
                                    };
                                }
                                ;
                                break;
                            case 6 /* MpegTsStreamType.PRIVATE_DATA */:
                                {
                                    if (hasEac3Descriptor) {
                                        info = {
                                            type: 'audio',
                                            codec: 'eac3',
                                            decoderConfig: null,
                                            aacCodecInfo: null,
                                            dtsFormat: null,
                                            numberOfChannels: -1,
                                            sampleRate: -1,
                                        };
                                    }
                                    else if (hasAc3Descriptor) {
                                        info = {
                                            type: 'audio',
                                            codec: 'ac3',
                                            decoderConfig: null,
                                            aacCodecInfo: null,
                                            dtsFormat: null,
                                            numberOfChannels: -1,
                                            sampleRate: -1,
                                        };
                                    }
                                    else if (hasDtsDescriptor) {
                                        info = {
                                            type: 'audio',
                                            codec: 'dts',
                                            decoderConfig: null,
                                            aacCodecInfo: null,
                                            dtsFormat: null,
                                            numberOfChannels: -1,
                                            sampleRate: -1,
                                        };
                                    }
                                }
                                ;
                                break;
                            default: {
                                // If we don't recognize the codec, we don't surface the track at all. This is because
                                // we can't determine its metadata and also have no idea how to packetize its data.
                                if (!ignoredStreamTypes.has(streamType)) {
                                    _logging_js__WEBPACK_IMPORTED_MODULE_6__/* .Logging */ .y._warn(`Note: MPEG-TS streams with stream_type 0x${streamType.toString(16)} are not`
                                        + ` currently supported.`);
                                    ignoredStreamTypes.add(streamType);
                                }
                            }
                        }
                        if (info) {
                            this.elementaryStreams.push({
                                demuxer: this,
                                pid: elementaryPid,
                                streamType,
                                initialized: false,
                                firstSection: null,
                                canBeTrustedWithKeyPackets: false,
                                info,
                                referencePesPackets: [],
                            });
                        }
                    }
                    hasProgramMap = true;
                }
                else {
                    const elementaryStream = this.elementaryStreams.find(x => x.pid === section.pid);
                    outer: if (elementaryStream && !elementaryStream.initialized) {
                        const pesPacketHeader = readPesPacketHeader(this, section, true);
                        if (!pesPacketHeader) {
                            throw new Error(`Couldn't read first PES packet for Elementary Stream with PID ${elementaryStream.pid}`);
                        }
                        elementaryStream.firstSection = section;
                        elementaryStream.canBeTrustedWithKeyPackets = section.randomAccessIndicator === 1;
                        if (this.input._initInput) {
                            const initDemuxer = (await this.input._initInput._getDemuxer());
                            if (initDemuxer.constructor !== MpegTsDemuxer) {
                                throw new Error('Init input must match the input\'s format.');
                            }
                            await initDemuxer.readMetadata();
                            const matchingStream = initDemuxer.elementaryStreams.find(x => (x.pid === section.pid && x.info.codec === elementaryStream.info.codec && x.initialized));
                            if (matchingStream) {
                                elementaryStream.info = matchingStream.info;
                                elementaryStream.initialized = true;
                                break outer; // We have the stream info, we're done
                            }
                        }
                        const context = new PacketReadingContext(elementaryStream, section.startPos);
                        if (elementaryStream.info.type === 'video') {
                            // We loop because in some files, the video parameters are not in the first packet
                            while (true) {
                                const contextAlias = context; // TyyyyypeScript 😩
                                contextAlias.suppliedPacket = null;
                                await context.markNextPacket();
                                if (elementaryStream.info.codec === 'avc') {
                                    if (!context.suppliedPacket) {
                                        throw new Error('Invalid AVC video stream; could not extract AVCDecoderConfigurationRecord'
                                            + ' from any packet.');
                                    }
                                    elementaryStream.info.avcCodecInfo
                                        = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .extractAvcDecoderConfigurationRecord */ .fH)(context.suppliedPacket.data);
                                    if (!elementaryStream.info.avcCodecInfo) {
                                        continue; // Search the next packet for it
                                    }
                                    const spsUnit = elementaryStream.info.avcCodecInfo.sequenceParameterSets[0];
                                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(spsUnit);
                                    const spsInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseAvcSps */ .eM)(spsUnit);
                                    elementaryStream.info.width = spsInfo.displayWidth;
                                    elementaryStream.info.height = spsInfo.displayHeight;
                                    const num = spsInfo.pixelAspectRatio.num;
                                    const den = spsInfo.pixelAspectRatio.den;
                                    elementaryStream.info.squarePixelWidth = elementaryStream.info.width;
                                    elementaryStream.info.squarePixelHeight = elementaryStream.info.height;
                                    if (num > 0 && den > 0) {
                                        if (num > den) {
                                            elementaryStream.info.squarePixelWidth = Math.round(elementaryStream.info.width * num / den);
                                        }
                                        else {
                                            elementaryStream.info.squarePixelHeight = Math.round(elementaryStream.info.height * den / num);
                                        }
                                    }
                                    elementaryStream.info.colorSpace = {
                                        primaries: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .COLOR_PRIMARIES_MAP_INVERSE */ .BL[spsInfo.colourPrimaries],
                                        transfer: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .TRANSFER_CHARACTERISTICS_MAP_INVERSE */ .x_[spsInfo.transferCharacteristics],
                                        matrix: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .MATRIX_COEFFICIENTS_MAP_INVERSE */ .fl[spsInfo.matrixCoefficients],
                                        fullRange: !!spsInfo.fullRangeFlag,
                                    };
                                    elementaryStream.info.reorderSize = spsInfo.maxDecFrameBuffering;
                                    break;
                                }
                                else if (elementaryStream.info.codec === 'hevc') {
                                    if (!context.suppliedPacket) {
                                        throw new Error('Invalid HEVC video stream; could not extract HVCDecoderConfigurationRecord'
                                            + ' from first packet.');
                                    }
                                    elementaryStream.info.hevcCodecInfo
                                        = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .extractHevcDecoderConfigurationRecord */ .D5)(context.suppliedPacket.data);
                                    if (!elementaryStream.info.hevcCodecInfo) {
                                        continue; // Search the next packet for it
                                    }
                                    const spsArray = elementaryStream.info.hevcCodecInfo.arrays.find(a => a.nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.SPS_NUT);
                                    const spsUnit = spsArray.nalUnits[0];
                                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(spsUnit);
                                    const spsInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseHevcSps */ .gT)(spsUnit);
                                    elementaryStream.info.width = spsInfo.displayWidth;
                                    elementaryStream.info.height = spsInfo.displayHeight;
                                    const num = spsInfo.pixelAspectRatio.num;
                                    const den = spsInfo.pixelAspectRatio.den;
                                    elementaryStream.info.squarePixelWidth = elementaryStream.info.width;
                                    elementaryStream.info.squarePixelHeight = elementaryStream.info.height;
                                    if (num > 0 && den > 0) {
                                        if (num > den) {
                                            elementaryStream.info.squarePixelWidth = Math.round(elementaryStream.info.width * num / den);
                                        }
                                        else {
                                            elementaryStream.info.squarePixelHeight = Math.round(elementaryStream.info.height * den / num);
                                        }
                                    }
                                    elementaryStream.info.colorSpace = {
                                        primaries: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .COLOR_PRIMARIES_MAP_INVERSE */ .BL[spsInfo.colourPrimaries],
                                        transfer: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .TRANSFER_CHARACTERISTICS_MAP_INVERSE */ .x_[spsInfo.transferCharacteristics],
                                        matrix: _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .MATRIX_COEFFICIENTS_MAP_INVERSE */ .fl[spsInfo.matrixCoefficients],
                                        fullRange: !!spsInfo.fullRangeFlag,
                                    };
                                    elementaryStream.info.reorderSize = spsInfo.maxDecFrameBuffering;
                                    break;
                                }
                                else {
                                    throw new Error('Unhandled.');
                                }
                            }
                            elementaryStream.info.decoderConfig = {
                                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_3__/* .extractVideoCodecString */ .QP)({
                                    width: elementaryStream.info.width,
                                    height: elementaryStream.info.height,
                                    codec: elementaryStream.info.codec,
                                    codecDescription: null,
                                    colorSpace: elementaryStream.info.colorSpace,
                                    avcType: 1,
                                    avcCodecInfo: elementaryStream.info.avcCodecInfo,
                                    hevcType: 'hev1',
                                    hevcCodecInfo: elementaryStream.info.hevcCodecInfo,
                                    vp9CodecInfo: null,
                                    av1CodecInfo: null,
                                    proresFormat: null,
                                }),
                                codedWidth: elementaryStream.info.width,
                                codedHeight: elementaryStream.info.height,
                                colorSpace: elementaryStream.info.colorSpace,
                            };
                            if (elementaryStream.info.width !== elementaryStream.info.squarePixelWidth
                                || elementaryStream.info.height !== elementaryStream.info.squarePixelHeight) {
                                elementaryStream.info.decoderConfig.displayAspectWidth
                                    = elementaryStream.info.squarePixelWidth;
                                elementaryStream.info.decoderConfig.displayAspectHeight
                                    = elementaryStream.info.squarePixelHeight;
                            }
                            elementaryStream.initialized = true;
                        }
                        else {
                            await context.markNextPacket();
                            if (!context.suppliedPacket) {
                                throw new Error(`Couldn't parse first media packet for Elementary Stream with`
                                    + ` PID ${elementaryStream.pid}`);
                            }
                            if (elementaryStream.info.codec === 'aac') {
                                const slice = _reader_js__WEBPACK_IMPORTED_MODULE_11__/* .FileSlice */ .x$.tempFromBytes(context.suppliedPacket.data);
                                const header = (0,_adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .readAdtsFrameHeader */ .lh)(slice);
                                if (!header) {
                                    throw new Error('Invalid AAC audio stream; could not read ADTS frame header from first packet.');
                                }
                                elementaryStream.info.aacCodecInfo = {
                                    isMpeg2: false,
                                    objectType: header.objectType,
                                };
                                if (header.channelConfiguration === 0) {
                                    // The channel layout comes from the PCE at the start of the frame's raw data block
                                    const headerSize = header.crcCheck === null
                                        ? _adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .MIN_ADTS_FRAME_HEADER_SIZE */ .gc
                                        : _adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$;
                                    const result = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .readAdtsProgramConfigElement */ .Zf)(context.suppliedPacket.data.subarray(headerSize, header.frameLength));
                                    if (!result) {
                                        throw new Error('Invalid AAC audio stream; ADTS frames with channel configuration 0 must'
                                            + ' begin with a program config element.');
                                    }
                                    elementaryStream.info.numberOfChannels
                                        = (0,_shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .getAacProgramConfigElementChannelCount */ .Yc)(result.programConfigElement);
                                }
                                else {
                                    elementaryStream.info.numberOfChannels
                                        = _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .aacChannelMap */ .Ti[header.channelConfiguration];
                                }
                                elementaryStream.info.sampleRate
                                    = _shared_aac_misc_js__WEBPACK_IMPORTED_MODULE_2__/* .aacFrequencyTable */ .Im[header.samplingFrequencyIndex];
                            }
                            else if (elementaryStream.info.codec === 'mp3') {
                                const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readU32Be */ .cN)(_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .FileSlice */ .x$.tempFromBytes(context.suppliedPacket.data));
                                const result = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .readMp3FrameHeader */ .P8)(word, context.suppliedPacket.data.byteLength);
                                if (!result.header) {
                                    throw new Error('Invalid MP3 audio stream; could not read frame header from first packet.');
                                }
                                elementaryStream.info.numberOfChannels = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .getMp3ChannelCount */ .fX)(result.header.channel);
                                elementaryStream.info.sampleRate = result.header.sampleRate;
                            }
                            else if (elementaryStream.info.codec === 'ac3') {
                                const frameInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseAc3SyncFrame */ .LM)(context.suppliedPacket.data);
                                if (!frameInfo) {
                                    throw new Error('Invalid AC-3 audio stream; could not read sync frame from first packet.');
                                }
                                if (frameInfo.fscod === 3) {
                                    throw new Error('Invalid AC-3 audio stream; reserved sample rate code found in first packet.');
                                }
                                elementaryStream.info.numberOfChannels
                                    = _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AC3_ACMOD_CHANNEL_COUNTS */ .ux[frameInfo.acmod] + frameInfo.lfeon;
                                elementaryStream.info.sampleRate = _shared_ac3_misc_js__WEBPACK_IMPORTED_MODULE_13__/* .AC3_SAMPLE_RATES */ .N[frameInfo.fscod];
                            }
                            else if (elementaryStream.info.codec === 'eac3') {
                                const frameInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseEac3SyncFrame */ .oL)(context.suppliedPacket.data);
                                if (!frameInfo) {
                                    throw new Error('Invalid E-AC-3 audio stream; could not read sync frame from first packet.');
                                }
                                const sampleRate = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .getEac3SampleRate */ .PK)(frameInfo);
                                if (sampleRate === null) {
                                    throw new Error('Invalid E-AC-3 audio stream; reserved sample rate code found in first packet.');
                                }
                                elementaryStream.info.numberOfChannels = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .getEac3ChannelCount */ .zV)(frameInfo);
                                elementaryStream.info.sampleRate = sampleRate;
                            }
                            else if (elementaryStream.info.codec === 'dts') {
                                const frameInfo = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseDtsFrame */ .CX)(context.suppliedPacket.data);
                                if (!frameInfo) {
                                    throw new Error('Invalid DTS audio stream; could not read frame header from first packet.');
                                }
                                elementaryStream.info.numberOfChannels = frameInfo.numberOfChannels;
                                elementaryStream.info.sampleRate = frameInfo.sampleRate;
                                if (frameInfo.core) {
                                    // Telling the two extension-only variants apart would need us to work out
                                    // whether the asset holds XLL or LBR data, so we leave those unlabeled
                                    elementaryStream.info.dtsFormat = frameInfo.hasExtensions ? 'dtsh' : 'dtsc';
                                }
                            }
                            else {
                                throw new Error('Unhandled.');
                            }
                            elementaryStream.info.decoderConfig = {
                                codec: (0,_codec_js__WEBPACK_IMPORTED_MODULE_3__/* .extractAudioCodecString */ .X0)({
                                    codec: elementaryStream.info.codec,
                                    codecDescription: null,
                                    aacCodecInfo: elementaryStream.info.aacCodecInfo,
                                    dtsFormat: elementaryStream.info.dtsFormat,
                                }),
                                numberOfChannels: elementaryStream.info.numberOfChannels,
                                sampleRate: elementaryStream.info.sampleRate,
                            };
                            elementaryStream.initialized = true;
                        }
                    }
                }
                const isDone = hasProgramMap && this.elementaryStreams.every(x => x.initialized);
                if (isDone) {
                    break;
                }
                currentPos += this.packetStride;
            }
            if (!hasProgramMap) {
                if (!hasProgramAssociationTable) {
                    throw new Error('No Program Association Table found in the file.');
                }
                throw new Error('No Program Map Table found in the file.');
            }
            for (const stream of this.elementaryStreams) {
                if (!stream.initialized) {
                    // Stream was declared but no initialization data for it was found
                    continue;
                }
                if (stream.info.type === 'video') {
                    this.trackBackingEntries.push(new MpegTsVideoTrackBacking(stream));
                }
                else {
                    this.trackBackingEntries.push(new MpegTsAudioTrackBacking(stream));
                }
            }
        })();
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.trackBackingEntries;
    }
    async getMetadataTags() {
        return {}; // Nothing for now
    }
    async getMimeType() {
        await this.readMetadata();
        const codecStrings = await Promise.all(this.trackBackingEntries.map(x => x.getDecoderConfig().then(c => c?.codec ?? null)));
        return (0,_mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .buildMpegTsMimeType */ .Vx)(codecStrings);
    }
    async readSection(startPos, full, contiguous = false) {
        let endPos = startPos;
        let currentPos = startPos;
        const chunks = [];
        let chunksByteLength = 0;
        let firstPacket = null;
        let mustAddSectionEnd = true;
        let randomAccessIndicator = 0;
        while (true) {
            const packet = await this.readPacket(currentPos);
            currentPos += this.packetStride;
            if (!packet) {
                break;
            }
            if (!firstPacket) {
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(packet.payloadUnitStartIndicator === 1); // Callers only start sections at such packets
                firstPacket = packet;
            }
            else {
                if (packet.pid !== firstPacket.pid) {
                    if (contiguous) {
                        // The section may well continue after the foreign packets, so this isn't necessarily its end
                        mustAddSectionEnd = false;
                        break;
                    }
                    else {
                        continue; // Ignore this packet
                    }
                }
                if (packet.payloadUnitStartIndicator === 1) {
                    break;
                }
            }
            const hasAdaptationField = !!(packet.adaptationFieldControl & 0b10);
            const hasPayload = !!(packet.adaptationFieldControl & 0b01);
            let adaptationFieldLength = 0;
            if (hasAdaptationField) {
                adaptationFieldLength = 1 + packet.body[0];
                // Extract random_access_indicator from first packet's adaptation field
                if (packet === firstPacket && adaptationFieldLength > 1) {
                    randomAccessIndicator = (packet.body[1] >> 6) & 1;
                }
            }
            if (hasPayload) {
                if (adaptationFieldLength === 0) {
                    chunks.push(packet.body);
                    chunksByteLength += packet.body.byteLength;
                }
                else {
                    chunks.push(packet.body.subarray(adaptationFieldLength));
                    chunksByteLength += packet.body.byteLength - adaptationFieldLength;
                }
            }
            endPos = currentPos;
            // 64 is just "a bit of data", enough for the PES packet header
            if (!full && chunksByteLength >= 64) {
                mustAddSectionEnd = false; // Not the actual section end
                break;
            }
            // Check if we already know this is a section end
            const isKnownSectionEnd = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .binarySearchExact */ .pl)(this.sectionEndPositions, endPos, x => x) !== -1;
            if (isKnownSectionEnd) {
                mustAddSectionEnd = false;
                break;
            }
        }
        if (mustAddSectionEnd) {
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .binarySearchLessOrEqual */ .eE)(this.sectionEndPositions, endPos, x => x);
            this.sectionEndPositions.splice(index + 1, 0, endPos);
        }
        if (!firstPacket) {
            return null;
        }
        let merged;
        if (chunks.length === 1) {
            merged = chunks[0];
        }
        else {
            const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
            merged = new Uint8Array(totalLength);
            let offset = 0;
            for (const chunk of chunks) {
                merged.set(chunk, offset);
                offset += chunk.length;
            }
        }
        return {
            startPos,
            pid: firstPacket.pid,
            payload: merged,
            randomAccessIndicator,
        };
    }
    async readPacketHeader(pos) {
        let slice = this.reader.requestSlice(pos, 4);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(slice))
            slice = await slice;
        if (!slice) {
            return null;
        }
        const syncByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readU8 */ .eo)(slice);
        if (syncByte !== 0x47) {
            throw new Error('Invalid TS packet sync byte; the file is likely corrupted.');
        }
        const nextTwoBytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readU16Be */ .mH)(slice);
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportErrorIndicator = nextTwoBytes >> 15;
        const payloadUnitStartIndicator = (nextTwoBytes >> 14) & 0x1;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportPriority = (nextTwoBytes >> 13) & 0x1;
        const pid = nextTwoBytes & 0x1FFF;
        const nextByte = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readU8 */ .eo)(slice);
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportScramblingControl = nextByte >> 6;
        const adaptationFieldControl = (nextByte >> 4) & 0x3;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const continuityCounter = nextByte & 0xF;
        return {
            payloadUnitStartIndicator,
            pid,
            adaptationFieldControl,
        };
    }
    async readPacket(pos) {
        // Code in here is duplicated from readPacketHeader for performance reasons
        let slice = this.reader.requestSlice(pos, _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(slice))
            slice = await slice;
        if (!slice) {
            return null;
        }
        const bytes = (0,_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .readBytes */ .io)(slice, _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .TS_PACKET_SIZE */ .ZT);
        const syncByte = bytes[0];
        if (syncByte !== 0x47) {
            throw new Error('Invalid TS packet sync byte; the file is likely corrupted.');
        }
        const nextTwoBytes = (bytes[1] << 8) + bytes[2];
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportErrorIndicator = nextTwoBytes >> 15;
        const payloadUnitStartIndicator = (nextTwoBytes >> 14) & 0x1;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportPriority = (nextTwoBytes >> 13) & 0x1;
        const pid = nextTwoBytes & 0x1FFF;
        const nextByte = bytes[3];
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const transportScramblingControl = nextByte >> 6;
        const adaptationFieldControl = (nextByte >> 4) & 0x3;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const continuityCounter = nextByte & 0xF;
        return {
            payloadUnitStartIndicator,
            pid,
            adaptationFieldControl,
            body: bytes.subarray(4),
        };
    }
    normalizeTimestamp(timestamp) {
        // If there's no info yet, initialize it anchored on this timestamp. Since we process packets sequentially when
        // extracting metadata, this means we'll anchor to the first PTS in the file.
        this.timestampWrapInfo ??= (0,_mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .createTimestampWrapInfo */ .dV)(timestamp);
        return (0,_mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .normalizeWrappedTimestamp */ .hD)(timestamp, this.timestampWrapInfo);
    }
}
const readPesPacketHeader = (demuxer, section, expectPts) => {
    if (section.payload.byteLength < 3) {
        return null;
    }
    const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(section.payload);
    const startCodePrefix = bitstream.readBits(24);
    if (startCodePrefix !== 0x000001) {
        return null;
    }
    const streamId = bitstream.readBits(8);
    bitstream.skipBits(16);
    if (streamId === 0b10111100 // program_stream_map
        || streamId === 0b10111110 // padding_stream
        || streamId === 0b10111111 // private_stream_2
        || streamId === 0b11110000 // ECM
        || streamId === 0b11110001 // EMM
        || streamId === 0b11111111 // program_stream_directory
        || streamId === 0b11110010 // DSMCC_stream
        || streamId === 0b11111000 // ITU-T Rec. H.222.1 type E stream
    ) {
        return null;
    }
    bitstream.skipBits(8);
    const ptsDtsFlags = bitstream.readBits(2);
    bitstream.skipBits(14);
    let pts = null;
    if (ptsDtsFlags === 0b10 || ptsDtsFlags === 0b11) {
        pts = 0;
        bitstream.skipBits(4);
        pts += bitstream.readBits(3) * (1 << 30);
        bitstream.skipBits(1);
        pts += bitstream.readBits(15) * (1 << 15);
        bitstream.skipBits(1);
        pts += bitstream.readBits(15);
        pts = demuxer.normalizeTimestamp(pts);
    }
    else {
        if (expectPts) {
            throw new Error(MISSING_PTS_ERROR_MESSAGE);
        }
    }
    return {
        sectionStartPos: section.startPos,
        pts,
        randomAccessIndicator: section.randomAccessIndicator,
    };
};
class MpegTsTrackBacking {
    constructor(elementaryStream) {
        this.elementaryStream = elementaryStream;
        this.packetBuffers = new WeakMap();
        /** Used for recreating PacketBuffers if necessary. */
        this.packetSectionStarts = new WeakMap();
    }
    getNumber() {
        const demuxer = this.elementaryStream.demuxer;
        const trackType = this.elementaryStream.info.type;
        let number = 0;
        for (const backing of demuxer.trackBackingEntries) {
            if (backing.getType() === trackType) {
                number++;
            }
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(backing instanceof MpegTsTrackBacking);
            if (backing.elementaryStream === this.elementaryStream) {
                break;
            }
        }
        return number;
    }
    getCodec() {
        throw new Error('Not implemented on base class.');
    }
    getInternalCodecId() {
        return this.elementaryStream.streamType;
    }
    getName() {
        return null;
    }
    getLanguageCode() {
        return _misc_js__WEBPACK_IMPORTED_MODULE_8__/* .UNDETERMINED_LANGUAGE */ .IR;
    }
    getDisposition() {
        return {
            ..._metadata_js__WEBPACK_IMPORTED_MODULE_7__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
            primary: false,
        };
    }
    getTimeResolution() {
        return _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        return null;
    }
    async getLiveRefreshInterval() {
        return null;
    }
    createEncodedPacket(suppliedPacket, duration, options) {
        let packetType;
        if (this.allPacketsAreKeyPackets()) {
            packetType = 'key';
        }
        else {
            packetType = suppliedPacket.randomAccessIndicator === 1
                ? 'key'
                : 'delta';
        }
        return new _packet_js__WEBPACK_IMPORTED_MODULE_10__/* .EncodedPacket */ .Z(options.metadataOnly ? _packet_js__WEBPACK_IMPORTED_MODULE_10__/* .PLACEHOLDER_DATA */ .T : suppliedPacket.data, packetType, suppliedPacket.pts / _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC, Math.max(duration / _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC, 0), suppliedPacket.sequenceNumber, suppliedPacket.data.byteLength);
    }
    async getFirstPacket(options) {
        const section = this.elementaryStream.firstSection;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(section);
        const context = new PacketReadingContext(this.elementaryStream, section.startPos);
        const buffer = new PacketBuffer(this, context);
        const result = await buffer.readNext();
        if (!result) {
            return null;
        }
        const packet = this.createEncodedPacket(result.packet, result.duration, options);
        this.packetBuffers.set(packet, buffer);
        this.packetSectionStarts.set(packet, result.packet.sectionStartPos);
        return packet;
    }
    async getNextPacket(packet, options) {
        let buffer = this.packetBuffers.get(packet);
        if (buffer) {
            // Remove PacketBuffer access from the old packet, it belongs to the next packet now. Remove it before any
            // async to prevent races
            this.packetBuffers.delete(packet);
            const result = await buffer.readNext();
            if (!result) {
                return null;
            }
            const newPacket = this.createEncodedPacket(result.packet, result.duration, options);
            this.packetBuffers.set(newPacket, buffer);
            this.packetSectionStarts.set(newPacket, result.packet.sectionStartPos);
            return newPacket;
        }
        // No buffer, we gotta do some rereading
        const sectionStartPos = this.packetSectionStarts.get(packet);
        if (sectionStartPos === undefined) {
            throw new Error('Packet was not created from this track.');
        }
        const demuxer = this.elementaryStream.demuxer;
        // Rewind by reorderSize PES packets, since the reordering (and with it the packet durations) depends on the
        // packets decoded before this one
        let startPos = sectionStartPos;
        let pesPacketsToRewind = this.getReorderSize();
        let pos = sectionStartPos - demuxer.packetStride;
        while (pesPacketsToRewind > 0 && pos >= demuxer.packetOffset) {
            const packetHeader = await demuxer.readPacketHeader(pos);
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(packetHeader);
            if (packetHeader.pid === this.elementaryStream.pid && packetHeader.payloadUnitStartIndicator === 1) {
                const pesSection = await demuxer.readSection(pos, false);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(pesSection);
                const pesHeader = readPesPacketHeader(demuxer, pesSection, false);
                if (pesHeader && pesHeader.pts !== null) {
                    startPos = pos;
                    pesPacketsToRewind--;
                }
            }
            pos -= demuxer.packetStride;
        }
        const context = new PacketReadingContext(this.elementaryStream, startPos);
        buffer = new PacketBuffer(this, context);
        // Advance until we pass the current packet's sequence number
        const targetSequenceNumber = packet.sequenceNumber;
        while (true) {
            const result = await buffer.readNext();
            if (!result) {
                return null;
            }
            if (result.packet.sequenceNumber > targetSequenceNumber) {
                // We found the next packet!
                const newPacket = this.createEncodedPacket(result.packet, result.duration, options);
                this.packetBuffers.set(newPacket, buffer);
                this.packetSectionStarts.set(newPacket, result.packet.sectionStartPos);
                return newPacket;
            }
        }
    }
    async getNextKeyPacket(packet, options) {
        let currentPacket = packet;
        // Just loop until we hit one
        while (true) {
            currentPacket = await this.getNextPacket(currentPacket, options);
            if (!currentPacket) {
                return null;
            }
            if (currentPacket.type === 'key') {
                return currentPacket;
            }
        }
    }
    getPacket(timestamp, options) {
        return this.doPacketLookup(timestamp, false, options);
    }
    getKeyPacket(timestamp, options) {
        return this.doPacketLookup(timestamp, true, options);
    }
    /**
     * Searches for the packet with the largest timestamp not larger than `timestamp` in the file, using a combination
     * of chunk-based binary search and linear refinement. The reason the coarse search is done in large chunks is to
     * make it more performant for small files and over high-latency readers such as the network.
     */
    async doPacketLookup(timestamp, keyframesOnly, options) {
        const searchPts = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .roundIfAlmostInteger */ .aI)(timestamp * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC);
        const demuxer = this.elementaryStream.demuxer;
        const { reader, seekChunkSize } = demuxer;
        const pid = this.elementaryStream.pid;
        const findFirstPesPacketHeaderInChunk = async (startPos, endPos) => {
            let currentPos = startPos;
            while (currentPos < endPos) {
                const packetHeader = await demuxer.readPacketHeader(currentPos);
                if (!packetHeader) {
                    return null;
                }
                if (packetHeader.pid === pid && packetHeader.payloadUnitStartIndicator === 1) {
                    const section = await demuxer.readSection(currentPos, false);
                    if (!section) {
                        return null;
                    }
                    const pesPacketHeader = readPesPacketHeader(demuxer, section, false);
                    if (pesPacketHeader && pesPacketHeader.pts !== null) {
                        return pesPacketHeader;
                    }
                }
                currentPos += demuxer.packetStride;
            }
            return null;
        };
        // Get the first PES packet of the track
        const firstSection = this.elementaryStream.firstSection;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(firstSection);
        const firstPesPacketHeader = readPesPacketHeader(demuxer, firstSection, true);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(firstPesPacketHeader);
        let scanStartPos;
        const referencePesPackets = this.elementaryStream.referencePesPackets;
        const referencePointIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .binarySearchLessOrEqual */ .eE)(referencePesPackets, searchPts, x => x.pts);
        const referencePoint = referencePointIndex !== -1 ? referencePesPackets[referencePointIndex] : null;
        if (referencePoint && searchPts - referencePoint.pts < _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC / 2) {
            // Reference point ain't too far away, prefer it over the chunk search
            scanStartPos = referencePoint.sectionStartPos;
        }
        else {
            let startChunkIndex = 0;
            if (reader.fileSize !== null
                // Packets presented before the first PES packet can only be leading frames right after it (think open
                // GOPs), so those don't need any searching
                && searchPts >= firstPesPacketHeader.pts) {
                const numChunks = Math.ceil(reader.fileSize / seekChunkSize);
                if (numChunks > 1) {
                    // Binary search to find the chunk with highest index whose first PES has pts <= searchPts
                    let low = 0;
                    let high = numChunks - 1;
                    startChunkIndex = low;
                    while (low <= high) {
                        const mid = Math.floor((low + high) / 2);
                        const chunkStartPos = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .floorToMultiple */ .Q5)(mid * seekChunkSize, demuxer.packetStride)
                            + firstPesPacketHeader.sectionStartPos;
                        const chunkEndPos = chunkStartPos + seekChunkSize;
                        const pesPacketHeader = await findFirstPesPacketHeaderInChunk(chunkStartPos, chunkEndPos);
                        if (!pesPacketHeader) {
                            // No PES packet found in this chunk, search left
                            high = mid - 1;
                            continue;
                        }
                        if (pesPacketHeader.pts <= searchPts) {
                            // This chunk's first PES is <= searchPts, it's a candidate
                            startChunkIndex = mid;
                            low = mid + 1; // Search right
                        }
                        else {
                            // Search left
                            high = mid - 1;
                        }
                    }
                }
            }
            scanStartPos = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .floorToMultiple */ .Q5)(startChunkIndex * seekChunkSize, demuxer.packetStride) + firstPesPacketHeader.sectionStartPos;
        }
        // Find the first PES packet at or after scanStartPos
        let currentPesHeader = await findFirstPesPacketHeaderInChunk(scanStartPos, reader.fileSize ?? Infinity);
        if (!currentPesHeader) {
            // Fall back to first packet
            currentPesHeader = firstPesPacketHeader;
        }
        const reorderSize = this.getReorderSize();
        const retrieveEncodedPacket = async (sectionStartPos, predicate) => {
            const context = new PacketReadingContext(this.elementaryStream, sectionStartPos);
            const buffer = new PacketBuffer(this, context);
            // Advance until the top-most presentation timestamp crosses or equals searchPts
            while (true) {
                const topPts = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .last */ ._g)(buffer.presentationOrderPackets)?.pts ?? -Infinity;
                if (topPts >= searchPts) {
                    break;
                }
                const didRead = await buffer.readNextPacket();
                if (!didRead) {
                    break;
                }
            }
            const targetIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .findLastIndex */ .Kl)(buffer.presentationOrderPackets, predicate);
            if (targetIndex === -1) {
                return null;
            }
            const targetPacket = buffer.presentationOrderPackets[targetIndex];
            // Pop packets in decode order until we hit the target packet
            buffer.decodeOrderPackets.splice(0, buffer.decodeOrderPackets.indexOf(targetPacket));
            const result = await buffer.readNext();
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(result);
            const packet = this.createEncodedPacket(result.packet, result.duration, options);
            this.packetBuffers.set(packet, buffer);
            this.packetSectionStarts.set(packet, result.packet.sectionStartPos);
            return packet;
        };
        if (!keyframesOnly || this.allPacketsAreKeyPackets()) {
            // Normat packet lookup case. Slightly easier since we just need to search (mostly) forward to find the
            // packet.
            // Linear scan to find the PES packet with largest pts <= searchPts. This will be used as the "midpoint"
            // of the next refinement step (which is needed because of B-frames).
            outer: while (true) {
                let currentPos = currentPesHeader.sectionStartPos + demuxer.packetStride;
                while (true) {
                    const packetHeader = await demuxer.readPacketHeader(currentPos);
                    if (!packetHeader) {
                        break outer; // End of file
                    }
                    if (packetHeader.pid === pid && packetHeader.payloadUnitStartIndicator === 1) {
                        const section = await demuxer.readSection(currentPos, false);
                        if (section) {
                            const nextPesHeader = readPesPacketHeader(demuxer, section, false);
                            if (nextPesHeader && nextPesHeader.pts !== null) {
                                if (nextPesHeader.pts > searchPts) {
                                    break outer;
                                }
                                currentPesHeader = nextPesHeader;
                                maybeInsertReferencePacket(this.elementaryStream, currentPesHeader);
                                break;
                            }
                        }
                    }
                    currentPos += demuxer.packetStride;
                }
            }
            // Rewind by reorderSize + 1 PES packets (even for audio! To ensure proper durations), but never past the
            // track's first PES packet, since anything before it isn't part of the track
            outer: for (let i = 0; i < reorderSize + 1; i++) {
                let pos = currentPesHeader.sectionStartPos - demuxer.packetStride;
                while (pos >= firstPesPacketHeader.sectionStartPos) {
                    const packetHeader = await demuxer.readPacketHeader(pos);
                    if (!packetHeader) {
                        break outer;
                    }
                    if (packetHeader.pid === pid && packetHeader.payloadUnitStartIndicator === 1) {
                        const section = await demuxer.readSection(pos, false);
                        if (section) {
                            const header = readPesPacketHeader(demuxer, section, false);
                            if (header && header.pts !== null) {
                                currentPesHeader = header;
                                break;
                            }
                        }
                    }
                    pos -= demuxer.packetStride;
                }
                if (pos < firstPesPacketHeader.sectionStartPos) {
                    break; // We've hit the track's first PES packet, there's nothing more to rewind
                }
            }
            return retrieveEncodedPacket(currentPesHeader.sectionStartPos, p => p.pts <= searchPts);
        }
        else {
            // Key packet lookup case. Slightly harder since the starting chunk may not have a key packet at all, which
            // means we might need to search the previous chunks until we find something.
            let currentChunkStartPos = scanStartPos;
            let nextChunkStartPos = null; // "next" as in later in the file, even tho we scan backwards
            while (true) {
                let bestKeyPesHeader = null;
                const isFirstChunk = currentChunkStartPos <= firstPesPacketHeader.sectionStartPos;
                let pesHeader;
                if (isFirstChunk) {
                    pesHeader = firstPesPacketHeader;
                }
                else {
                    pesHeader = await findFirstPesPacketHeaderInChunk(currentChunkStartPos, nextChunkStartPos ?? reader.fileSize ?? Infinity);
                }
                let passedSearchPts = false;
                let lookaheadCount = 0;
                let context = null; // Walks the chunk's packets in order
                outer: while (pesHeader) {
                    if (nextChunkStartPos !== null && pesHeader.sectionStartPos >= nextChunkStartPos) {
                        // Stop at the next chunk boundary
                        break;
                    }
                    if (pesHeader.pts <= searchPts) {
                        let isKeyPacket;
                        if (this.elementaryStream.canBeTrustedWithKeyPackets) {
                            isKeyPacket = pesHeader.randomAccessIndicator === 1;
                        }
                        else {
                            context ??= new PacketReadingContext(this.elementaryStream, pesHeader.sectionStartPos);
                            // Advance to the first packet that starts in this PES packet
                            while (!context.suppliedPacket
                                || context.suppliedPacket.sectionStartPos < pesHeader.sectionStartPos) {
                                context.suppliedPacket = null;
                                await context.markNextPacket();
                                if (!context.suppliedPacket) {
                                    break;
                                }
                            }
                            isKeyPacket = context.suppliedPacket?.sectionStartPos === pesHeader.sectionStartPos
                                && context.suppliedPacket.randomAccessIndicator === 1;
                        }
                        if (isKeyPacket) {
                            bestKeyPesHeader = pesHeader;
                        }
                    }
                    if (pesHeader.pts > searchPts) {
                        passedSearchPts = true;
                    }
                    // If we've passed searchPts, do lookahead for reorderSize more packets just to be sure
                    if (passedSearchPts) {
                        lookaheadCount++;
                        if (lookaheadCount > reorderSize) {
                            break;
                        }
                    }
                    // Find next PES packet
                    let currentPos = pesHeader.sectionStartPos + demuxer.packetStride;
                    while (true) {
                        const packetHeader = await demuxer.readPacketHeader(currentPos);
                        if (!packetHeader) {
                            break outer; // End of file
                        }
                        if (packetHeader.pid === pid && packetHeader.payloadUnitStartIndicator === 1) {
                            const section = await demuxer.readSection(currentPos, false);
                            if (section) {
                                const nextPesHeader = readPesPacketHeader(demuxer, section, false);
                                if (nextPesHeader && nextPesHeader.pts !== null) {
                                    pesHeader = nextPesHeader;
                                    maybeInsertReferencePacket(this.elementaryStream, pesHeader);
                                    break;
                                }
                            }
                        }
                        currentPos += demuxer.packetStride;
                    }
                }
                if (bestKeyPesHeader) {
                    let startPesHeader = bestKeyPesHeader;
                    if (lookaheadCount === 0) {
                        // Packet is at the end of stream, let's rewind a little to obtain the correct packet duration
                        outer: for (let i = 0; i < reorderSize + 1; i++) {
                            let pos = startPesHeader.sectionStartPos - demuxer.packetStride;
                            while (pos >= firstPesPacketHeader.sectionStartPos) {
                                const packetHeader = await demuxer.readPacketHeader(pos);
                                if (!packetHeader) {
                                    break outer;
                                }
                                if (packetHeader.pid === pid && packetHeader.payloadUnitStartIndicator === 1) {
                                    const section = await demuxer.readSection(pos, false);
                                    if (section) {
                                        const header = readPesPacketHeader(demuxer, section, false);
                                        if (header && header.pts !== null) {
                                            startPesHeader = header;
                                            break;
                                        }
                                    }
                                }
                                pos -= demuxer.packetStride;
                            }
                            if (pos < firstPesPacketHeader.sectionStartPos) {
                                break; // We've hit the track's first PES packet, there's nothing more to rewind
                            }
                        }
                    }
                    const encodedPacket = await retrieveEncodedPacket(startPesHeader.sectionStartPos, p => p.pts <= searchPts && p.randomAccessIndicator === 1);
                    if (encodedPacket) {
                        return encodedPacket;
                    }
                    else {
                        // The key packet didn't materialize (can happen with odd packetization where packets take their
                        // timestamp from a later PES packet), so let's keep looking further back
                    }
                }
                if (isFirstChunk) {
                    return null;
                }
                // No key frame found in this chunk, move one chunk to the left
                nextChunkStartPos = currentChunkStartPos;
                currentChunkStartPos = Math.max((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .floorToMultiple */ .Q5)(currentChunkStartPos - firstPesPacketHeader.sectionStartPos - seekChunkSize, demuxer.packetStride) + firstPesPacketHeader.sectionStartPos, firstPesPacketHeader.sectionStartPos);
            }
        }
    }
}
class MpegTsVideoTrackBacking extends MpegTsTrackBacking {
    getType() {
        return 'video';
    }
    getCodec() {
        return this.elementaryStream.info.codec;
    }
    getCodedWidth() {
        return this.elementaryStream.info.width;
    }
    getCodedHeight() {
        return this.elementaryStream.info.height;
    }
    getSquarePixelWidth() {
        return this.elementaryStream.info.squarePixelWidth;
    }
    getSquarePixelHeight() {
        return this.elementaryStream.info.squarePixelHeight;
    }
    getTransformationMatrix() {
        return [..._misc_js__WEBPACK_IMPORTED_MODULE_8__/* .IDENTITY_MATRIX */ .Pb];
    }
    async getColorSpace() {
        return this.elementaryStream.info.colorSpace;
    }
    async canBeTransparent() {
        return false;
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(this.elementaryStream.info.decoderConfig);
        return this.elementaryStream.info.decoderConfig;
    }
    allPacketsAreKeyPackets() {
        return false;
    }
    getReorderSize() {
        return this.elementaryStream.info.reorderSize;
    }
}
class MpegTsAudioTrackBacking extends MpegTsTrackBacking {
    getType() {
        return 'audio';
    }
    getCodec() {
        return this.elementaryStream.info.codec;
    }
    getNumberOfChannels() {
        return this.elementaryStream.info.numberOfChannels;
    }
    getSampleRate() {
        return this.elementaryStream.info.sampleRate;
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(this.elementaryStream.info.decoderConfig);
        return this.elementaryStream.info.decoderConfig;
    }
    allPacketsAreKeyPackets() {
        return true;
    }
    getReorderSize() {
        return 0; // No reordering, since no B-frames because goated
    }
}
const maybeInsertReferencePacket = (elementaryStream, pesPacketHeader) => {
    const referencePesPackets = elementaryStream.referencePesPackets;
    const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .binarySearchLessOrEqual */ .eE)(referencePesPackets, pesPacketHeader.sectionStartPos, x => x.sectionStartPos);
    const minByteDistance = elementaryStream.demuxer.minReferencePointByteDistance;
    if (index >= 0) {
        // Since pts and file position don't necessarily have a monotonic relationship (since pts can go crazy),
        // let's see if inserting at the given index would violate the pts order. If so, return.
        const entry = referencePesPackets[index];
        if (pesPacketHeader.pts <= entry.pts) {
            return false;
        }
        if (pesPacketHeader.sectionStartPos - entry.sectionStartPos < minByteDistance) {
            // Too close
            return false;
        }
    }
    if (index < referencePesPackets.length - 1) {
        const nextEntry = referencePesPackets[index + 1];
        if (nextEntry.pts < pesPacketHeader.pts) {
            // Out of order
            return false;
        }
        if (nextEntry.sectionStartPos - pesPacketHeader.sectionStartPos < minByteDistance) {
            // Too close
            return false;
        }
    }
    referencePesPackets.splice(index + 1, 0, {
        sectionStartPos: pesPacketHeader.sectionStartPos,
        pts: pesPacketHeader.pts,
        randomAccessIndicator: pesPacketHeader.randomAccessIndicator,
    });
    return true;
};
/** Stateful context used to extract exact encoded packets from the underlying data stream. */
class PacketReadingContext {
    constructor(elementaryStream, pesPacketStartPos) {
        this.reachedEnd = false;
        this.isInPesPacket = false;
        this.pesHeaderBytesLeft = 0;
        this.pesDataBytesLeft = 0;
        // Positions are relative to `pesPacketStartPos`
        this.currentPos = 0;
        this.endPos = 0;
        this.scratch = new Uint8Array(2 ** 16);
        this.scratchStartPos = 0;
        this.pesPackets = [];
        this.pesPacketDataStartPositions = [];
        this.lastSuppliedPesPacket = null;
        this.nextPts = null;
        this.suppliedPacket = null;
        this.elementaryStream = elementaryStream;
        this.pid = elementaryStream.pid;
        this.demuxer = elementaryStream.demuxer;
        this.nextTsPacketPos = pesPacketStartPos;
    }
    ensureBuffered(length) {
        const remaining = this.endPos - this.currentPos;
        if (remaining >= length) {
            return length;
        }
        return this.bufferData(length - remaining)
            .then(() => Math.min(this.endPos - this.currentPos, length));
    }
    async bufferData(length) {
        const targetEndPos = this.endPos + length;
        // Data is taken in one TS packet at a time
        while (this.endPos < targetEndPos && !this.reachedEnd) {
            const pos = this.nextTsPacketPos;
            const packet = await this.demuxer.readPacket(pos);
            if (!packet) {
                this.reachedEnd = true;
                break;
            }
            this.nextTsPacketPos += this.demuxer.packetStride;
            if (packet.pid !== this.pid) {
                continue;
            }
            if (packet.payloadUnitStartIndicator === 1) {
                this.isInPesPacket = false;
                const section = await this.demuxer.readSection(pos, false);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(section);
                const header = readPesPacketHeader(this.demuxer, section, false);
                if (!header) {
                    continue; // Not a PES packet we can use, so skip over its whole section
                }
                const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(section.payload);
                bitstream.skipBits(32);
                const pesPacketLength = bitstream.readBits(16);
                const BYTES_UNTIL_END_OF_PES_PACKET_LENGTH = 6;
                bitstream.skipBits(16);
                const pesHeaderDataLength = bitstream.readBits(8);
                this.pesHeaderBytesLeft = bitstream.pos / 8 + pesHeaderDataLength;
                // "A value of 0 indicates that the PES packet length is neither specified nor bounded and is allowed
                // only in PES packets whose payload consists of bytes from a video elementary stream contained in
                // transport stream packets."
                this.pesDataBytesLeft = pesPacketLength > 0
                    ? Math.max(BYTES_UNTIL_END_OF_PES_PACKET_LENGTH + pesPacketLength - this.pesHeaderBytesLeft, 0)
                    : Infinity;
                this.isInPesPacket = true;
                this.pesPackets.push(header);
                this.pesPacketDataStartPositions.push(this.endPos);
            }
            if (!this.isInPesPacket || !(packet.adaptationFieldControl & 0b01)) {
                continue;
            }
            const body = packet.body;
            let start = packet.adaptationFieldControl & 0b10 ? 1 + body[0] : 0;
            const skippedHeaderBytes = Math.min(this.pesHeaderBytesLeft, Math.max(body.byteLength - start, 0));
            this.pesHeaderBytesLeft -= skippedHeaderBytes;
            start += skippedHeaderBytes;
            // Anything past the declared PES packet length is stuffing
            const end = Math.min(body.byteLength, start + this.pesDataBytesLeft);
            if (end <= start) {
                continue;
            }
            const byteCount = end - start;
            this.pesDataBytesLeft -= byteCount;
            const scratchLength = this.endPos - this.scratchStartPos;
            if (scratchLength + byteCount > this.scratch.byteLength) {
                const scratch = new Uint8Array(2 * this.scratch.byteLength);
                scratch.set(this.scratch.subarray(0, scratchLength));
                this.scratch = scratch;
            }
            this.scratch.set(body.subarray(start, end), scratchLength);
            this.endPos += byteCount;
        }
    }
    readBytes(length) {
        const start = this.currentPos - this.scratchStartPos;
        this.currentPos += length;
        return this.scratch.subarray(start, start + length);
    }
    readU8() {
        return this.scratch[this.currentPos++ - this.scratchStartPos];
    }
    seekTo(pos) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(pos >= this.scratchStartPos);
        this.currentPos = pos;
    }
    skip(n) {
        this.seekTo(this.currentPos + n);
    }
    async markNextPacket() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(!this.suppliedPacket);
        const elementaryStream = this.elementaryStream;
        if (elementaryStream.info.type === 'video') {
            // Our job here is to separate the video stream into access units. Sometimes this is easy (like when AUDs
            // are present), sometimes it's a little harder.
            const codec = elementaryStream.info.codec;
            const CHUNK_SIZE = 1024;
            if (codec !== 'avc' && codec !== 'hevc') {
                throw new Error('Unhandled.');
            }
            const nalHeaderSize = codec === 'avc' ? 1 : 2;
            let packetStartPos = null;
            let frameStartFound = false;
            let lastFirstMacroblockInSlice = 0;
            while (true) {
                let remaining = this.ensureBuffered(CHUNK_SIZE);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                    remaining = await remaining;
                if (remaining === 0) {
                    break;
                }
                const chunkStartPos = this.currentPos;
                const chunk = this.readBytes(remaining);
                const length = chunk.byteLength;
                let i = 0;
                while (i < length) {
                    const zeroIndex = chunk.indexOf(0, i);
                    if (zeroIndex === -1 || zeroIndex >= length) {
                        break;
                    }
                    i = zeroIndex;
                    const posBeforeZero = chunkStartPos + i;
                    // Need 3 more bytes after the 0x00 to recognize a start code prefix
                    if (i + 3 >= length) {
                        // Not enough data in current chunk, seek back and let the next iteration handle it
                        this.seekTo(posBeforeZero);
                        break;
                    }
                    const b1 = chunk[i + 1];
                    const b2 = chunk[i + 2];
                    const b3 = chunk[i + 3];
                    let startCodeLength = 0;
                    // Check for 4-byte start code (0x00000001)
                    if (b1 === 0x00 && b2 === 0x00 && b3 === 0x01) {
                        startCodeLength = 4;
                    }
                    else if (b1 === 0x00 && b2 === 0x01) {
                        // 3-byte start code (0x000001)
                        startCodeLength = 3;
                    }
                    if (startCodeLength === 0) {
                        // Not a start code, continue
                        i++;
                        continue;
                    }
                    const startCodePos = posBeforeZero;
                    // The packet only really begins at the first NAL unit; anything before it isn't usable
                    packetStartPos ??= startCodePos;
                    const nalHeaderStart = i + startCodeLength;
                    const payloadStart = nalHeaderStart + nalHeaderSize;
                    // We read the NAL header plus, for slices, the start of the slice header to decode the
                    // first_mb_in_slice / first_slice_segment_in_pic_flag. Make sure at least a byte of it is there.
                    if (payloadStart + 1 > length) {
                        this.seekTo(posBeforeZero);
                        break;
                    }
                    const headerByte0 = chunk[nalHeaderStart];
                    let nalUnitType;
                    let isSlice;
                    let isAccessUnitStart;
                    let isAccessUnitDelimiter;
                    if (codec === 'avc') {
                        nalUnitType = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .extractNalUnitTypeForAvc */ .uN)(headerByte0);
                        isSlice = nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.NON_IDR_SLICE
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.SLICE_DPA
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.IDR;
                        isAccessUnitStart = nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.SEI
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.SPS
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.PPS
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.AUD;
                        isAccessUnitDelimiter = nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AvcNalUnitType */ .mY.AUD;
                    }
                    else {
                        nalUnitType = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .extractNalUnitTypeForHevc */ .O9)(headerByte0);
                        const layerId = ((headerByte0 & 1) << 5) | (chunk[nalHeaderStart + 1] >> 3);
                        if (layerId > 0) {
                            // Higher layers don't delimit the base-layer frames we care about
                            i += startCodeLength;
                            continue;
                        }
                        // VCL slices: 0..RASL_R, plus the IRAP range BLA_W_LP..CRA_NUT
                        isSlice = nalUnitType <= _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.RASL_R
                            || (nalUnitType >= _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.BLA_W_LP && nalUnitType <= 21);
                        // VPS..AUD, prefix SEI, and the reserved/unspecified non-VCL ranges
                        isAccessUnitStart = (nalUnitType >= _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.VPS_NUT && nalUnitType <= 35)
                            || nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.PREFIX_SEI_NUT
                            || (nalUnitType >= 41 && nalUnitType <= 44)
                            || (nalUnitType >= 48 && nalUnitType <= 55);
                        isAccessUnitDelimiter = nalUnitType === _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .HevcNalUnitType */ .iJ.AUD_NUT;
                    }
                    let isFrameBoundary = false;
                    if (isSlice) {
                        let startsNewPicture;
                        if (codec === 'avc') {
                            // first_mb_in_slice may not be fully buffered yet, in which case reading it either runs
                            // past the end (where Bitstream reads zeros) or throws from all those zeros
                            const bitstream = new _shared_bitstream_js__WEBPACK_IMPORTED_MODULE_14__/* .Bitstream */ ._(chunk.subarray(payloadStart));
                            let firstMacroblockInSlice;
                            try {
                                firstMacroblockInSlice = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .readExpGolomb */ .IP)(bitstream);
                            }
                            catch {
                                firstMacroblockInSlice = null;
                            }
                            if (firstMacroblockInSlice === null || bitstream.getBitsLeft() < 0) {
                                this.seekTo(posBeforeZero);
                                break;
                            }
                            startsNewPicture = !frameStartFound || firstMacroblockInSlice <= lastFirstMacroblockInSlice;
                            lastFirstMacroblockInSlice = firstMacroblockInSlice;
                        }
                        else {
                            startsNewPicture = (chunk[payloadStart] >> 7) === 1;
                        }
                        if (startsNewPicture) {
                            if (frameStartFound) {
                                isFrameBoundary = true;
                            }
                            else {
                                frameStartFound = true;
                            }
                        }
                    }
                    else if (isAccessUnitStart && frameStartFound) {
                        isFrameBoundary = true;
                    }
                    else if (isAccessUnitDelimiter) {
                        // An AUD always begins a new access unit. We haven't seen a slice yet, so whatever came before
                        // it holds no picture; let's drop it
                        packetStartPos = startCodePos;
                    }
                    if (isFrameBoundary) {
                        // End the packet at this start code (the next frame begins here)
                        const packetLength = startCodePos - packetStartPos;
                        this.seekTo(packetStartPos);
                        return this.supplyPacket(packetLength, 0);
                    }
                    i += startCodeLength;
                }
                if (remaining < CHUNK_SIZE) {
                    // End of stream
                    break;
                }
            }
            // End of stream - emit whatever's left as the final packet, unless it holds no picture
            if (frameStartFound) {
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(packetStartPos !== null);
                const packetLength = this.endPos - packetStartPos;
                this.seekTo(packetStartPos);
                return this.supplyPacket(packetLength, 0);
            }
        }
        else {
            const codec = elementaryStream.info.codec;
            const CHUNK_SIZE = 128;
            while (true) {
                let remaining = this.ensureBuffered(CHUNK_SIZE);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                    remaining = await remaining;
                const startPos = this.currentPos;
                while (this.currentPos - startPos < remaining) {
                    const byte = this.readU8();
                    if (codec === 'aac') {
                        if (byte !== 0xff) {
                            continue;
                        }
                        this.skip(-1);
                        const possibleHeaderStartPos = this.currentPos;
                        let remaining = this.ensureBuffered(_adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        if (remaining < _adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$) {
                            return;
                        }
                        const headerBytes = this.readBytes(_adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .MAX_ADTS_FRAME_HEADER_SIZE */ .Y$);
                        const header = (0,_adts_adts_reader_js__WEBPACK_IMPORTED_MODULE_1__/* .readAdtsFrameHeader */ .lh)(_reader_js__WEBPACK_IMPORTED_MODULE_11__/* .FileSlice */ .x$.tempFromBytes(headerBytes));
                        if (header) {
                            this.seekTo(possibleHeaderStartPos);
                            let remaining = this.ensureBuffered(header.frameLength);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                                remaining = await remaining;
                            return this.supplyPacket(remaining, _adts_adts_demuxer_js__WEBPACK_IMPORTED_MODULE_0__/* .SAMPLES_PER_AAC_FRAME */ .s * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC / elementaryStream.info.sampleRate);
                        }
                        else {
                            this.seekTo(possibleHeaderStartPos + 1);
                        }
                    }
                    else if (codec === 'mp3') {
                        if (byte !== 0xff) {
                            continue;
                        }
                        this.skip(-1);
                        const possibleHeaderStartPos = this.currentPos;
                        let remaining = this.ensureBuffered(_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .MP3_FRAME_HEADER_SIZE */ .D_);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        if (remaining < _shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .MP3_FRAME_HEADER_SIZE */ .D_) {
                            return;
                        }
                        const headerBytes = this.readBytes(_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .MP3_FRAME_HEADER_SIZE */ .D_);
                        const word = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .toDataView */ .Zc)(headerBytes).getUint32(0);
                        const result = (0,_shared_mp3_misc_js__WEBPACK_IMPORTED_MODULE_9__/* .readMp3FrameHeader */ .P8)(word, null);
                        if (result.header) {
                            this.seekTo(possibleHeaderStartPos);
                            let remaining = this.ensureBuffered(result.header.totalSize);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                                remaining = await remaining;
                            const duration = result.header.audioSamplesInFrame * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC
                                / elementaryStream.info.sampleRate;
                            return this.supplyPacket(remaining, duration);
                        }
                        else {
                            this.seekTo(possibleHeaderStartPos + 1);
                        }
                    }
                    else if (codec === 'ac3') {
                        if (byte !== 0x0b) {
                            continue;
                        }
                        this.skip(-1);
                        const possibleSyncPos = this.currentPos;
                        // Need at least 5 bytes for sync word + CRC + fscod/frmsizecod
                        let remaining = this.ensureBuffered(5);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        if (remaining < 5) {
                            return;
                        }
                        const headerBytes = this.readBytes(5);
                        // Verify sync word (0x0B77)
                        if (headerBytes[0] !== 0x0b || headerBytes[1] !== 0x77) {
                            this.seekTo(possibleSyncPos + 1);
                            continue;
                        }
                        const fscod = headerBytes[4] >> 6;
                        const frmsizecod = headerBytes[4] & 0x3f;
                        if (fscod === 3 || frmsizecod > 37) {
                            // Invalid
                            this.seekTo(possibleSyncPos + 1);
                            continue;
                        }
                        const frameSize = _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AC3_FRAME_SIZES */ .Pl[3 * frmsizecod + fscod];
                        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(frameSize !== undefined);
                        this.seekTo(possibleSyncPos);
                        remaining = this.ensureBuffered(frameSize);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        const duration = _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .AC3_SAMPLES_PER_FRAME */ .Ir * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC / elementaryStream.info.sampleRate;
                        return this.supplyPacket(remaining, duration);
                    }
                    else if (codec === 'eac3') {
                        if (byte !== 0x0b) {
                            continue;
                        }
                        this.skip(-1);
                        const possibleSyncPos = this.currentPos;
                        // Need at least 5 bytes for E-AC-3 header parsing (sync word + frmsiz + fscod/numblkscod)
                        let remaining = this.ensureBuffered(5);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        if (remaining < 5) {
                            return;
                        }
                        const headerBytes = this.readBytes(5);
                        if (headerBytes[0] !== 0x0b || headerBytes[1] !== 0x77) {
                            this.seekTo(possibleSyncPos + 1);
                            continue;
                        }
                        const frmsiz = ((headerBytes[2] & 0x07) << 8) | headerBytes[3];
                        let frameSize = (frmsiz + 1) * 2;
                        const fscod = headerBytes[4] >> 6;
                        const numblkscod = fscod === 3 ? 3 : (headerBytes[4] >> 4) & 0x03;
                        const numblks = _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .EAC3_NUMBLKS_TABLE */ .FY[numblkscod];
                        // Dependent substreams extend the frame before them to more channels, so they're part of its
                        // access unit
                        while (true) {
                            this.seekTo(possibleSyncPos);
                            const neededBytes = frameSize + 4;
                            let remaining = this.ensureBuffered(neededBytes);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                                remaining = await remaining;
                            if (remaining < neededBytes) {
                                break;
                            }
                            this.seekTo(possibleSyncPos + frameSize);
                            const nextHeaderBytes = this.readBytes(4);
                            if (nextHeaderBytes[0] !== 0x0b
                                || nextHeaderBytes[1] !== 0x77
                                || (nextHeaderBytes[2] >> 6) !== 1 // strmtyp of a dependent substream
                            ) {
                                break;
                            }
                            frameSize += 2 * ((((nextHeaderBytes[2] & 0x07) << 8) | nextHeaderBytes[3]) + 1);
                        }
                        this.seekTo(possibleSyncPos);
                        remaining = this.ensureBuffered(frameSize);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        // Duration = numblks * 256 samples per block
                        const samplesPerFrame = numblks * 256;
                        const duration = samplesPerFrame * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC / elementaryStream.info.sampleRate;
                        return this.supplyPacket(remaining, duration);
                    }
                    else if (codec === 'dts') {
                        if (byte !== 0x7f && byte !== 0x64) {
                            continue;
                        }
                        this.skip(-1);
                        const possibleSyncPos = this.currentPos;
                        let remaining = this.ensureBuffered(_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_CORE_FRAME_HEADER_SIZE */ .mB);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        if (remaining < _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_CORE_FRAME_HEADER_SIZE */ .mB) {
                            return;
                        }
                        const headerBytes = this.readBytes(_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_CORE_FRAME_HEADER_SIZE */ .mB);
                        const core = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseDtsCoreFrameHeader */ .Wt)(headerBytes);
                        let leadingExss = core ? null : (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseDtsExssHeader */ .Zt)(headerBytes);
                        if (!core && !leadingExss) {
                            this.seekTo(possibleSyncPos + 1);
                            continue;
                        }
                        if (leadingExss && !leadingExss.asset) {
                            // The static fields and the asset descriptor reach past the bytes we read for the
                            // core header, so take another look with the substream's whole header available
                            this.seekTo(possibleSyncPos);
                            const headerBound = Math.min(leadingExss.frameSize, _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_EXSS_MAX_HEADER_SIZE */ .$N);
                            let remaining = this.ensureBuffered(headerBound);
                            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                                remaining = await remaining;
                            leadingExss = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseDtsExssHeader */ .Zt)(this.readBytes(remaining)) ?? leadingExss;
                        }
                        let frameSize = core ? core.frameSize : leadingExss.frameSize;
                        // Extension-only streams put exactly one substream in each frame, so it's only a core
                        // frame that needs us to go looking for the extensions riding along with it. The core is
                        // padded out to a 4-byte boundary before the first of them starts.
                        if (core) {
                            let nextSubstreamPos = Math.ceil(core.frameSize / 4) * 4;
                            while (true) {
                                this.seekTo(possibleSyncPos);
                                const neededBytes = nextSubstreamPos + _codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_EXSS_HEADER_PREFIX_SIZE */ .l9;
                                let remaining = this.ensureBuffered(neededBytes);
                                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                                    remaining = await remaining;
                                if (remaining < neededBytes) {
                                    break;
                                }
                                this.seekTo(possibleSyncPos + nextSubstreamPos);
                                const exss = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .parseDtsExssHeader */ .Zt)(this.readBytes(_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .DTS_EXSS_HEADER_PREFIX_SIZE */ .l9));
                                if (!exss) {
                                    break;
                                }
                                nextSubstreamPos += exss.frameSize;
                                frameSize = nextSubstreamPos;
                            }
                        }
                        // Only the substream leading the frame declares how many samples the frame holds
                        const sampleCount = core?.sampleCount ?? leadingExss.asset?.sampleCount;
                        if (sampleCount === undefined) {
                            this.seekTo(possibleSyncPos + 1);
                            continue;
                        }
                        this.seekTo(possibleSyncPos);
                        remaining = this.ensureBuffered(frameSize);
                        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .isThenable */ .Qg)(remaining))
                            remaining = await remaining;
                        const duration = sampleCount * _mpeg_ts_misc_js__WEBPACK_IMPORTED_MODULE_12__/* .MPEG_TS_TIMESCALE */ .cC / elementaryStream.info.sampleRate;
                        return this.supplyPacket(remaining, duration);
                    }
                    else {
                        throw new Error('Unhandled.');
                    }
                }
                if (remaining < CHUNK_SIZE) {
                    break;
                }
            }
        }
    }
    /** Supplies the context with a new encoded packet, beginning at the current position. */
    supplyPacket(packetLength, intrinsicDuration) {
        const pesPacketIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .findLastIndex */ .Kl)(this.pesPacketDataStartPositions, x => x <= this.currentPos);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(pesPacketIndex !== -1);
        const currentPesPacket = this.pesPackets[pesPacketIndex];
        const currentPesPacketDataStartPos = this.pesPacketDataStartPositions[pesPacketIndex];
        let pts;
        if (this.lastSuppliedPesPacket === currentPesPacket) {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(this.nextPts !== null);
            pts = this.nextPts;
        }
        else {
            if (currentPesPacket.pts === null) {
                throw new Error(MISSING_PTS_ERROR_MESSAGE);
            }
            pts = currentPesPacket.pts;
            maybeInsertReferencePacket(this.elementaryStream, currentPesPacket);
        }
        this.lastSuppliedPesPacket = currentPesPacket;
        this.nextPts = pts + intrinsicDuration;
        const sectionStartPos = currentPesPacket.sectionStartPos;
        // The sequence number is the starting position of the section the PES packet is in, PLUS the offset within the
        // PES packet where the packet starts.
        const sequenceNumber = sectionStartPos + (this.currentPos - currentPesPacketDataStartPos);
        const data = this.readBytes(packetLength).slice();
        let randomAccessIndicator = currentPesPacket.randomAccessIndicator;
        if (randomAccessIndicator === 0 && !this.elementaryStream.canBeTrustedWithKeyPackets) {
            if (this.elementaryStream.info.type === 'audio') {
                randomAccessIndicator = 1;
            }
            else {
                if (this.elementaryStream.info.decoderConfig) {
                    const isKey = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_4__/* .determineVideoPacketType */ .PR)(this.elementaryStream.info.codec, this.elementaryStream.info.decoderConfig, data) === 'key';
                    randomAccessIndicator = Number(isKey);
                }
                else {
                    // We're reading packets before the decoder config is determined
                }
            }
        }
        const roundedPts = Math.round(pts);
        this.suppliedPacket = {
            pts: roundedPts,
            intrinsicDuration: Math.round(pts + intrinsicDuration) - roundedPts,
            data,
            sequenceNumber,
            sectionStartPos,
            randomAccessIndicator,
        };
        // Nothing before the end of the packet is needed anymore
        const keptStart = this.currentPos - this.scratchStartPos;
        this.scratch.copyWithin(0, keptStart, this.endPos - this.scratchStartPos);
        this.scratchStartPos = this.currentPos;
        const keptPesPacketIndex = (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .findLastIndex */ .Kl)(this.pesPacketDataStartPositions, x => x <= this.currentPos);
        this.pesPackets.splice(0, keptPesPacketIndex);
        this.pesPacketDataStartPositions.splice(0, keptPesPacketIndex);
    }
}
/**
 * A buffer that simulates decoder frame reordering to compute packet durations. Packets arrive in decode order but
 * durations are based on presentation order.
 */
class PacketBuffer {
    constructor(backing, context) {
        this.decodeOrderPackets = [];
        this.reorderBuffer = [];
        this.presentationOrderPackets = [];
        this.reachedEnd = false;
        this.lastDuration = 0;
        this.backing = backing;
        this.context = context;
        this.reorderSize = backing.getReorderSize();
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(this.reorderSize >= 0);
    }
    async readNext() {
        if (this.decodeOrderPackets.length === 0) {
            // We need the next packet
            const didRead = await this.readNextPacket();
            if (!didRead) {
                return null;
            }
        }
        // Ensure we know the next packet in presentation order so we can compute the current packet's duration
        await this.ensureCurrentPacketHasNext();
        const packet = this.decodeOrderPackets[0];
        // Let's compute the duration
        const presentationIndex = this.presentationOrderPackets.indexOf(packet);
        let duration;
        if (presentationIndex !== -1 && presentationIndex < this.presentationOrderPackets.length - 1) {
            const nextPacket = this.presentationOrderPackets[presentationIndex + 1];
            duration = nextPacket.pts - packet.pts;
            this.lastDuration = duration;
        }
        else if (packet.intrinsicDuration > 0) {
            // The packet has no known successor (or isn't even placed yet when timestamps are messed up), but the codec
            // tells us how long it lasts
            duration = packet.intrinsicDuration;
        }
        else if (presentationIndex > 0) {
            // Let's say it lasts as long as the packet presented before it
            duration = packet.pts - this.presentationOrderPackets[presentationIndex - 1].pts;
        }
        else {
            duration = this.lastDuration; // Reasonable heuristic
        }
        this.decodeOrderPackets.shift();
        // Shrink the presentation array as much as possible
        while (this.presentationOrderPackets.length > 0) {
            const first = this.presentationOrderPackets[0];
            if (this.decodeOrderPackets.includes(first)) {
                break;
            }
            this.presentationOrderPackets.shift();
        }
        return { packet, duration };
    }
    async readNextPacket() {
        if (this.reachedEnd) {
            return false;
        }
        let suppliedPacket;
        if (this.context.suppliedPacket) {
            // Small optimization: there was already a supplied packet in the context, so let's first use that one
            suppliedPacket = this.context.suppliedPacket;
        }
        else {
            await this.context.markNextPacket();
            suppliedPacket = this.context.suppliedPacket;
        }
        this.context.suppliedPacket = null;
        if (!suppliedPacket) {
            this.reachedEnd = true;
            this.flushReorderBuffer();
            return false;
        }
        this.decodeOrderPackets.push(suppliedPacket);
        this.processPacketThroughReorderBuffer(suppliedPacket);
        return true;
    }
    async ensureCurrentPacketHasNext() {
        const current = this.decodeOrderPackets[0];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_8__/* .assert */ .vA)(current);
        while (true) {
            const presentationIndex = this.presentationOrderPackets.indexOf(current);
            // Check if current packet has a next packet
            if (presentationIndex !== -1 && presentationIndex <= this.presentationOrderPackets.length - 2) {
                break;
            }
            // Cap it so that nonsensical timestamps don't scan the entire file
            if (this.decodeOrderPackets.length > 4 * (this.reorderSize + 1)) {
                break;
            }
            const didRead = await this.readNextPacket();
            if (!didRead) {
                break;
            }
        }
    }
    processPacketThroughReorderBuffer(packet) {
        this.reorderBuffer.push(packet);
        // If buffer is now overfull, output the packet with smallest PTS
        if (this.reorderBuffer.length > this.reorderSize) {
            let minIndex = 0;
            for (let i = 1; i < this.reorderBuffer.length; i++) {
                if (this.reorderBuffer[i].pts < this.reorderBuffer[minIndex].pts) {
                    minIndex = i;
                }
            }
            const packet = this.reorderBuffer[minIndex];
            this.presentationOrderPackets.push(packet);
            this.reorderBuffer.splice(minIndex, 1);
        }
    }
    flushReorderBuffer() {
        this.reorderBuffer.sort((a, b) => a.pts - b.pts);
        this.presentationOrderPackets.push(...this.reorderBuffer);
        this.reorderBuffer.length = 0;
    }
}


/***/ },

/***/ 3194
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   S: () => (/* binding */ OggDemuxer)
/* harmony export */ });
/* harmony import */ var _codec_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(4998);
/* harmony import */ var _codec_data_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(9695);
/* harmony import */ var _demuxer_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(4020);
/* harmony import */ var _metadata_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(5607);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(2106);
/* harmony import */ var _packet_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(5098);
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(5305);
/* harmony import */ var _ogg_misc_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(4400);
/* harmony import */ var _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(7039);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */









const MAX_LOGICAL_BITSTREAMS = 64;
const VORBIS_IDENTIFICATION_HEADER_SIZE = 30;
const OPUS_IDENTIFICATION_HEADER_MIN_SIZE = 19;
class OggDemuxer extends _demuxer_js__WEBPACK_IMPORTED_MODULE_2__/* .Demuxer */ .B {
    constructor(input) {
        super(input);
        this.metadataPromise = null;
        this.bitstreams = [];
        this.trackBackings = [];
        this.metadataTags = {};
        this.reader = input._reader;
    }
    async readMetadata() {
        return this.metadataPromise ??= (async () => {
            let currentPos = 0;
            while (true) {
                let slice = this.reader.requestSliceRange(currentPos, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_HEADER_SIZE */ .H9);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice)
                    break;
                const page = (0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readPageHeader */ .BF)(slice);
                if (!page) {
                    break;
                }
                const isBos = !!(page.headerType & 0x02);
                if (!isBos) {
                    // All bos pages for all bitstreams are required to be at the start, so if the page is not bos then
                    // we know we've seen all bitstreams (minus chaining)
                    break;
                }
                if (this.bitstreams.length === MAX_LOGICAL_BITSTREAMS) {
                    throw new Error(`Too many (> ${MAX_LOGICAL_BITSTREAMS}) logical bitstreams.`);
                }
                this.bitstreams.push({
                    serialNumber: page.serialNumber,
                    bosPage: page,
                    description: null,
                    numberOfChannels: -1,
                    sampleRate: -1,
                    codecInfo: {
                        codec: null,
                        vorbisInfo: null,
                        opusInfo: null,
                    },
                    lastMetadataPacket: null,
                });
                currentPos = page.headerStartPos + page.totalSize;
            }
            for (const bitstream of this.bitstreams) {
                const firstPacket = await this.readPacket(bitstream.bosPage, 0);
                if (!firstPacket) {
                    continue;
                }
                if (
                // Check for Vorbis
                firstPacket.data.byteLength >= VORBIS_IDENTIFICATION_HEADER_SIZE
                    && firstPacket.data[0] === 0x01 // Packet type 1 = identification header
                    && firstPacket.data[1] === 0x76 // 'v'
                    && firstPacket.data[2] === 0x6f // 'o'
                    && firstPacket.data[3] === 0x72 // 'r'
                    && firstPacket.data[4] === 0x62 // 'b'
                    && firstPacket.data[5] === 0x69 // 'i'
                    && firstPacket.data[6] === 0x73 // 's'
                ) {
                    await this.readVorbisMetadata(firstPacket, bitstream);
                }
                else if (
                // Check for Opus
                firstPacket.data.byteLength >= OPUS_IDENTIFICATION_HEADER_MIN_SIZE
                    && firstPacket.data[0] === 0x4f // 'O'
                    && firstPacket.data[1] === 0x70 // 'p'
                    && firstPacket.data[2] === 0x75 // 'u'
                    && firstPacket.data[3] === 0x73 // 's'
                    && firstPacket.data[4] === 0x48 // 'H'
                    && firstPacket.data[5] === 0x65 // 'e'
                    && firstPacket.data[6] === 0x61 // 'a'
                    && firstPacket.data[7] === 0x64 // 'd'
                ) {
                    await this.readOpusMetadata(firstPacket, bitstream);
                }
                if (bitstream.codecInfo.codec !== null) {
                    this.trackBackings.push(new OggAudioTrackBacking(bitstream, this));
                }
            }
        })();
    }
    async readVorbisMetadata(firstPacket, bitstream) {
        let nextPacketPosition = await this.findNextPacketStart(firstPacket);
        if (!nextPacketPosition) {
            return;
        }
        const secondPacket = await this.readPacket(nextPacketPosition.startPage, nextPacketPosition.startSegmentIndex);
        if (!secondPacket) {
            return;
        }
        nextPacketPosition = await this.findNextPacketStart(secondPacket);
        if (!nextPacketPosition) {
            return;
        }
        const thirdPacket = await this.readPacket(nextPacketPosition.startPage, nextPacketPosition.startSegmentIndex);
        if (!thirdPacket) {
            return;
        }
        if (secondPacket.data[0] !== 0x03 || thirdPacket.data[0] !== 0x05) {
            return;
        }
        const view = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .toDataView */ .Zc)(firstPacket.data);
        const numberOfChannels = view.getUint8(11);
        const sampleRate = view.getUint32(12, true);
        if (numberOfChannels === 0 || sampleRate === 0) {
            throw new Error('Invalid Vorbis identification header: channel count and sample rate must not be 0.');
        }
        const lacingValues = [];
        const addBytesToSegmentTable = (bytes) => {
            while (true) {
                lacingValues.push(Math.min(255, bytes));
                if (bytes < 255) {
                    break;
                }
                bytes -= 255;
            }
        };
        addBytesToSegmentTable(firstPacket.data.length);
        addBytesToSegmentTable(secondPacket.data.length);
        // We don't add the last packet to the segment table, as it is assumed to be whatever bytes remain
        const description = new Uint8Array(1 + lacingValues.length
            + firstPacket.data.length + secondPacket.data.length + thirdPacket.data.length);
        description[0] = 2; // Num entries in the segment table
        description.set(lacingValues, 1);
        description.set(firstPacket.data, 1 + lacingValues.length);
        description.set(secondPacket.data, 1 + lacingValues.length + firstPacket.data.length);
        description.set(thirdPacket.data, 1 + lacingValues.length + firstPacket.data.length + secondPacket.data.length);
        bitstream.codecInfo.codec = 'vorbis';
        bitstream.description = description;
        bitstream.lastMetadataPacket = thirdPacket;
        bitstream.numberOfChannels = numberOfChannels;
        bitstream.sampleRate = sampleRate;
        const blockSizeByte = view.getUint8(28);
        bitstream.codecInfo.vorbisInfo = {
            blocksizes: [
                1 << (blockSizeByte & 0xf),
                1 << (blockSizeByte >> 4),
            ],
            modeBlockflags: (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .parseModesFromVorbisSetupPacket */ .Co)(thirdPacket.data).modeBlockflags,
        };
        (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .readVorbisComments */ .Oc)(secondPacket.data.subarray(7), this.metadataTags); // Skip header type and 'vorbis'
    }
    async readOpusMetadata(firstPacket, bitstream) {
        // From https://datatracker.ietf.org/doc/html/rfc7845#section-5:
        // "An Ogg Opus logical stream contains exactly two mandatory header packets: an identification header and a
        // comment header."
        const nextPacketPosition = await this.findNextPacketStart(firstPacket);
        if (!nextPacketPosition) {
            return;
        }
        const secondPacket = await this.readPacket(nextPacketPosition.startPage, nextPacketPosition.startSegmentIndex);
        if (!secondPacket) {
            return;
        }
        bitstream.codecInfo.codec = 'opus';
        bitstream.description = firstPacket.data;
        bitstream.lastMetadataPacket = secondPacket;
        const header = (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .parseOpusIdentificationHeader */ .Qf)(firstPacket.data);
        bitstream.numberOfChannels = header.outputChannelCount;
        bitstream.sampleRate = _codec_js__WEBPACK_IMPORTED_MODULE_0__/* .OPUS_SAMPLE_RATE */ .yo; // Always the same
        bitstream.codecInfo.opusInfo = {
            preSkip: header.preSkip,
        };
        (0,_codec_data_js__WEBPACK_IMPORTED_MODULE_1__/* .readVorbisComments */ .Oc)(secondPacket.data.subarray(8), this.metadataTags); // Skip 'OpusTags'
    }
    async readPacket(startPage, startSegmentIndex) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(startSegmentIndex < startPage.lacingValues.length);
        let startDataOffset = 0;
        for (let i = 0; i < startSegmentIndex; i++) {
            startDataOffset += startPage.lacingValues[i];
        }
        let currentPage = startPage;
        let currentDataOffset = startDataOffset;
        let currentSegmentIndex = startSegmentIndex;
        const chunks = [];
        outer: while (true) {
            // Load the entire page data
            let pageSlice = this.reader.requestSlice(currentPage.dataStartPos, currentPage.dataSize);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(pageSlice))
                pageSlice = await pageSlice;
            if (!pageSlice) {
                return null; // The page is cut off
            }
            const pageData = (0,_reader_js__WEBPACK_IMPORTED_MODULE_6__/* .readBytes */ .io)(pageSlice, currentPage.dataSize);
            while (true) {
                if (currentSegmentIndex === currentPage.lacingValues.length) {
                    chunks.push(pageData.subarray(startDataOffset, currentDataOffset));
                    break;
                }
                const lacingValue = currentPage.lacingValues[currentSegmentIndex];
                currentDataOffset += lacingValue;
                if (lacingValue < 255) {
                    chunks.push(pageData.subarray(startDataOffset, currentDataOffset));
                    break outer;
                }
                currentSegmentIndex++;
            }
            // The packet extends to the next page; let's find it
            let currentPos = currentPage.headerStartPos + currentPage.totalSize;
            while (true) {
                let headerSlice = this.reader.requestSliceRange(currentPos, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_HEADER_SIZE */ .H9);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(headerSlice))
                    headerSlice = await headerSlice;
                if (!headerSlice) {
                    return null;
                }
                const nextPage = (0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readPageHeader */ .BF)(headerSlice);
                if (!nextPage) {
                    return null;
                }
                currentPage = nextPage;
                if (currentPage.serialNumber === startPage.serialNumber) {
                    break;
                }
                currentPos = currentPage.headerStartPos + currentPage.totalSize;
            }
            startDataOffset = 0;
            currentDataOffset = 0;
            currentSegmentIndex = 0;
        }
        const totalPacketSize = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        if (totalPacketSize === 0) {
            throw new Error('Invalid Ogg stream: empty packets are only allowed at the very end of a stream.');
        }
        const packetData = new Uint8Array(totalPacketSize);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            packetData.set(chunk, offset);
            offset += chunk.length;
        }
        return {
            data: packetData,
            endPage: currentPage,
            endSegmentIndex: currentSegmentIndex,
        };
    }
    async findNextPacketStart(lastPacket) {
        let startPage = lastPacket.endPage;
        let startSegmentIndex = lastPacket.endSegmentIndex + 1;
        if (startSegmentIndex === startPage.lacingValues.length) {
            const isEos = !!(startPage.headerType & 0x04);
            if (isEos) {
                // The page is marked as the last page of the logical bitstream, so we won't find anything beyond it
                return null;
            }
            // Search for the next page belonging to the same bitstream
            let currentPos = startPage.headerStartPos + startPage.totalSize;
            while (true) {
                let slice = this.reader.requestSliceRange(currentPos, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_HEADER_SIZE */ .H9);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice) {
                    return null;
                }
                const nextPage = (0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readPageHeader */ .BF)(slice);
                if (!nextPage) {
                    return null;
                }
                if (nextPage.serialNumber === startPage.serialNumber) {
                    startPage = nextPage;
                    startSegmentIndex = 0;
                    break;
                }
                currentPos = nextPage.headerStartPos + nextPage.totalSize;
            }
        }
        // VLC ends streams with an empty packet, which carries nothing, so there's no next packet then
        const isFinalEmptyPacket = !!(startPage.headerType & 0x04)
            && startSegmentIndex === startPage.lacingValues.length - 1
            && startPage.lacingValues[startSegmentIndex] === 0;
        if (isFinalEmptyPacket) {
            return null;
        }
        return {
            startPage,
            startSegmentIndex,
        };
    }
    async getMimeType() {
        await this.readMetadata();
        const codecStrings = await Promise.all(this.trackBackings.map(x => x.getDecoderConfig().then(c => c?.codec ?? null)));
        return (0,_ogg_misc_js__WEBPACK_IMPORTED_MODULE_7__/* .buildOggMimeType */ .Ob)({
            codecStrings: codecStrings.filter(Boolean),
        });
    }
    async getTrackBackings() {
        await this.readMetadata();
        return this.trackBackings;
    }
    async getMetadataTags() {
        await this.readMetadata();
        return this.metadataTags;
    }
}
class OggAudioTrackBacking {
    constructor(bitstream, demuxer) {
        this.bitstream = bitstream;
        this.demuxer = demuxer;
        this.encodedPacketToMetadata = new WeakMap();
        this.sequentialScanCache = [];
        this.sequentialScanMutex = new _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .AsyncMutex */ .aD();
        this.firstTimestampInSamplesPromise = null;
        const codec = bitstream.codecInfo.codec;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(codec);
        if (codec === 'vorbis') {
            this.internalSampleRate = bitstream.sampleRate;
        }
        else if (codec === 'opus') {
            // Opus always uses a fixed sample rate for its internal calculations, even if the actual rate is different
            this.internalSampleRate = _codec_js__WEBPACK_IMPORTED_MODULE_0__/* .OPUS_SAMPLE_RATE */ .yo;
        }
        else {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assertNever */ .xb)(codec);
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(false);
        }
    }
    getType() {
        return 'audio';
    }
    getNumber() {
        // All Ogg tracks are audio, so the track's index + 1 is its number
        const index = this.demuxer.trackBackings.findIndex(x => x.bitstream === this.bitstream);
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(index !== -1);
        return index + 1;
    }
    getNumberOfChannels() {
        return this.bitstream.numberOfChannels;
    }
    getSampleRate() {
        return this.bitstream.sampleRate;
    }
    getTimeResolution() {
        return this.bitstream.sampleRate;
    }
    isRelativeToUnixEpoch() {
        return false;
    }
    getUnixTimeForTimestamp() {
        return null;
    }
    getPairingMask() {
        return 1n;
    }
    getBitrate() {
        return null;
    }
    getAverageBitrate() {
        return null;
    }
    async getDurationFromMetadata() {
        return null; // Not stored anywhere
    }
    async getLiveRefreshInterval() {
        return null;
    }
    getCodec() {
        return this.bitstream.codecInfo.codec;
    }
    getInternalCodecId() {
        return null;
    }
    async getDecoderConfig() {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.bitstream.codecInfo.codec);
        return {
            codec: this.bitstream.codecInfo.codec,
            numberOfChannels: this.bitstream.numberOfChannels,
            sampleRate: this.bitstream.sampleRate,
            description: this.bitstream.description ?? undefined,
        };
    }
    getName() {
        return null;
    }
    getLanguageCode() {
        return _misc_js__WEBPACK_IMPORTED_MODULE_4__/* .UNDETERMINED_LANGUAGE */ .IR;
    }
    getDisposition() {
        return {
            ..._metadata_js__WEBPACK_IMPORTED_MODULE_3__/* .DEFAULT_TRACK_DISPOSITION */ .gM,
            primary: false,
        };
    }
    granulePositionToTimestampInSamples(granulePosition) {
        const codec = this.bitstream.codecInfo.codec;
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(codec);
        if (codec === 'vorbis') {
            return granulePosition;
        }
        else if (codec === 'opus') {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.bitstream.codecInfo.opusInfo);
            return granulePosition - this.bitstream.codecInfo.opusInfo.preSkip;
        }
        else {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assertNever */ .xb)(codec);
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(false);
        }
    }
    createEncodedPacketFromOggPacket(packet, additional, options) {
        if (!packet) {
            return null;
        }
        const { durationInSamples, vorbisBlockSize } = (0,_ogg_misc_js__WEBPACK_IMPORTED_MODULE_7__/* .extractSampleMetadata */ .nL)(packet.data, this.bitstream.codecInfo, additional.vorbisLastBlocksize);
        const encodedPacket = new _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .EncodedPacket */ .Z(options.metadataOnly ? _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T : packet.data, 'key', additional.timestampInSamples / this.internalSampleRate, durationInSamples / this.internalSampleRate, packet.endPage.headerStartPos + packet.endSegmentIndex, packet.data.byteLength);
        this.encodedPacketToMetadata.set(encodedPacket, {
            packet,
            timestampInSamples: additional.timestampInSamples,
            durationInSamples,
            vorbisLastBlockSize: additional.vorbisLastBlocksize,
            vorbisBlockSize,
        });
        return encodedPacket;
    }
    getFirstTimestampInSamples() {
        return this.firstTimestampInSamplesPromise ??= (async () => {
            const defaultTimestampInSamples = this.granulePositionToTimestampInSamples(0);
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.bitstream.lastMetadataPacket);
            let position = await this.demuxer.findNextPacketStart(this.bitstream.lastMetadataPacket);
            if (!position) {
                return defaultTimestampInSamples;
            }
            // The first page on which any packet completes may have a granule position larger or smaller than the
            // number of samples in the packets completing on it, meaning the stream starts at a different time. So,
            // let's sum up the durations of these packets and compare.
            let firstEndPage = null;
            let totalDurationInSamples = 0;
            let firstPacketDurationInSamples = null;
            let vorbisLastBlocksize = null;
            while (position) {
                const packet = await this.demuxer.readPacket(position.startPage, position.startSegmentIndex);
                if (!packet) {
                    break;
                }
                firstEndPage ??= packet.endPage;
                if (packet.endPage.headerStartPos !== firstEndPage.headerStartPos) {
                    break;
                }
                const { durationInSamples, vorbisBlockSize } = (0,_ogg_misc_js__WEBPACK_IMPORTED_MODULE_7__/* .extractSampleMetadata */ .nL)(packet.data, this.bitstream.codecInfo, vorbisLastBlocksize);
                totalDurationInSamples += durationInSamples;
                firstPacketDurationInSamples ??= durationInSamples;
                vorbisLastBlocksize = vorbisBlockSize;
                position = await this.demuxer.findNextPacketStart(packet);
            }
            if (!firstEndPage) {
                return defaultTimestampInSamples;
            }
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(firstPacketDurationInSamples !== null);
            const startInSamples = firstEndPage.granulePosition - totalDurationInSamples;
            if (firstEndPage.granulePosition !== -1 && !(firstEndPage.headerType & 0x04)) {
                return defaultTimestampInSamples + startInSamples;
            }
            const codec = this.bitstream.codecInfo.codec;
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(codec);
            let minStartInSamples;
            if (codec === 'vorbis') {
                minStartInSamples = -firstPacketDurationInSamples;
            }
            else if (codec === 'opus') {
                minStartInSamples = 0;
            }
            else {
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assertNever */ .xb)(codec);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(false);
            }
            return defaultTimestampInSamples + Math.max(startInSamples, minStartInSamples);
        })();
    }
    async getFirstPacket(options) {
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.bitstream.lastMetadataPacket);
        const packetPosition = await this.demuxer.findNextPacketStart(this.bitstream.lastMetadataPacket);
        if (!packetPosition) {
            return null;
        }
        const timestampInSamples = await this.getFirstTimestampInSamples();
        const packet = await this.demuxer.readPacket(packetPosition.startPage, packetPosition.startSegmentIndex);
        return this.createEncodedPacketFromOggPacket(packet, {
            timestampInSamples,
            vorbisLastBlocksize: null,
        }, options);
    }
    async getNextPacket(prevPacket, options) {
        const prevMetadata = this.encodedPacketToMetadata.get(prevPacket);
        if (!prevMetadata) {
            throw new Error('Packet was not created from this track.');
        }
        const packetPosition = await this.demuxer.findNextPacketStart(prevMetadata.packet);
        if (!packetPosition) {
            return null;
        }
        const timestampInSamples = prevMetadata.timestampInSamples + prevMetadata.durationInSamples;
        const packet = await this.demuxer.readPacket(packetPosition.startPage, packetPosition.startSegmentIndex);
        return this.createEncodedPacketFromOggPacket(packet, {
            timestampInSamples,
            vorbisLastBlocksize: prevMetadata.vorbisBlockSize,
        }, options);
    }
    async getPacket(timestamp, options) {
        if (this.demuxer.reader.fileSize === null) {
            // No file size known, can't do binary search, but fall back to sequential algo instead
            return this.getPacketSequential(timestamp, options);
        }
        const timestampInSamples = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .roundIfAlmostInteger */ .aI)(timestamp * this.internalSampleRate);
        const firstTimestampInSamples = await this.getFirstTimestampInSamples();
        if (timestampInSamples === firstTimestampInSamples) {
            // Fast path for the first timestamp - avoids binary search when playing back from the start
            return this.getFirstPacket(options);
        }
        if (timestampInSamples < firstTimestampInSamples) {
            // There's nothing here
            return null;
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(this.bitstream.lastMetadataPacket);
        const startPosition = await this.demuxer.findNextPacketStart(this.bitstream.lastMetadataPacket);
        if (!startPosition) {
            return null;
        }
        let lowPage = startPosition.startPage;
        let high = this.demuxer.reader.fileSize;
        const lowPages = [lowPage];
        // First, let's perform a binary search (bisection search) on the file to find the approximate page where
        // we'll find the packet. We want to find a page whose end packet position is less than or equal to the
        // packet position we're searching for.
        // Outer loop: Does the binary search
        outer: while (lowPage.headerStartPos + lowPage.totalSize < high) {
            const low = lowPage.headerStartPos;
            const mid = Math.floor((low + high) / 2);
            let searchStartPos = mid;
            // Inner loop: Does a linear forward scan if the page cannot be found immediately
            while (true) {
                const until = Math.min(searchStartPos + _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_SIZE */ .H4, high - _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0);
                let searchSlice = this.demuxer.reader.requestSlice(searchStartPos, Math.max(until - searchStartPos, 0));
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(searchSlice))
                    searchSlice = await searchSlice;
                if (!searchSlice || !(0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .findNextPageHeader */ .v5)(searchSlice, until, this.bitstream.serialNumber)) {
                    if (high <= mid + _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0) {
                        // The range can't be narrowed any further
                        break outer;
                    }
                    high = mid + _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0;
                    continue outer;
                }
                const pageStartPos = searchSlice.filePos;
                let headerSlice = this.demuxer.reader.requestSliceRange(pageStartPos, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_HEADER_SIZE */ .H9);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(headerSlice))
                    headerSlice = await headerSlice;
                const page = headerSlice && (0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readPageHeader */ .BF)(headerSlice);
                // Serial numbers are basically random numbers, and the chance of finding a fake page with matching
                // serial number is astronomically low, so we can be pretty sure a page with our serial is legit.
                // Pages of other bitstreams (or junk) we simply scan past; validating them via their checksum instead
                // could be abused to make us checksum huge amounts of data over and over.
                if (!page || page.serialNumber !== this.bitstream.serialNumber) {
                    searchStartPos = pageStartPos + 4; // 'OggS' is 4 bytes
                    continue;
                }
                const isContinuationPage = page.granulePosition === -1;
                if (isContinuationPage) {
                    // No packet ends on this page - keep looking
                    searchStartPos = page.headerStartPos + page.totalSize;
                    continue;
                }
                // The page is valid and belongs to our bitstream; let's check its granule position to see where we
                // need to take the bisection search. A page cut off by the end of the file counts as too late.
                if (this.granulePositionToTimestampInSamples(page.granulePosition) > timestampInSamples
                    || page.headerStartPos + page.totalSize > this.demuxer.reader.fileSize) {
                    high = page.headerStartPos;
                }
                else {
                    lowPage = page;
                    lowPages.push(page);
                }
                continue outer;
            }
        }
        // Now we have the last page with a packet position <= the packet position we're looking for, but there
        // might be multiple pages with the packet position, in which case we actually need to find the first of
        // such pages. We'll do this in two steps: First, let's find the latest page we know with an earlier packet
        // position, and then linear scan ourselves forward until we find the correct page.
        let lowerPage = startPosition.startPage;
        for (const otherLowPage of lowPages) {
            if (otherLowPage.granulePosition === lowPage.granulePosition) {
                break;
            }
            if (!lowerPage || otherLowPage.headerStartPos > lowerPage.headerStartPos) {
                lowerPage = otherLowPage;
            }
        }
        let currentPage = lowerPage;
        // Keep track of the pages we traversed, we need these later for backwards seeking
        const previousPages = [currentPage];
        while (true) {
            // This loop must terminate as we'll eventually reach lowPage
            if (currentPage.serialNumber === this.bitstream.serialNumber
                && currentPage.granulePosition === lowPage.granulePosition) {
                break;
            }
            const nextPos = currentPage.headerStartPos + currentPage.totalSize;
            let slice = this.demuxer.reader.requestSliceRange(nextPos, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MIN_PAGE_HEADER_SIZE */ .b0, _ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .MAX_PAGE_HEADER_SIZE */ .H9);
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .isThenable */ .Qg)(slice))
                slice = await slice;
            const nextPage = slice && (0,_ogg_reader_js__WEBPACK_IMPORTED_MODULE_8__/* .readPageHeader */ .BF)(slice);
            if (!nextPage) {
                // There's junk between the pages, so we can't walk any further. Let's just jump to the page we know.
                currentPage = lowPage;
                previousPages.push(lowPage);
                break;
            }
            currentPage = nextPage;
            if (currentPage.serialNumber === this.bitstream.serialNumber) {
                previousPages.push(currentPage);
            }
        }
        let currentSegmentIndex = null;
        let currentTimestampInSamples;
        let currentTimestampIsCorrect;
        // These indicate the end position of the packet that the granule position belongs to
        let endPage = currentPage;
        let endSegmentIndex = 0;
        if (currentPage.headerStartPos === startPosition.startPage.headerStartPos) {
            currentTimestampInSamples = firstTimestampInSamples;
            currentTimestampIsCorrect = true;
            currentSegmentIndex = 0;
        }
        else {
            // Holds since lowPage, if not the start page, came out of the bisection, which skips such pages
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(currentPage.granulePosition !== -1);
            currentTimestampInSamples = 0; // Placeholder value! We'll refine it once we can
            currentTimestampIsCorrect = false;
            // Find the segment index of the next packet
            for (let i = currentPage.lacingValues.length - 1; i >= 0; i--) {
                const value = currentPage.lacingValues[i];
                if (value < 255) {
                    // We know the last packet ended at i, so the next one starts at i + 1
                    currentSegmentIndex = i + 1;
                    break;
                }
            }
            // This must hold: Since this page has a granule position set, that means there must be a packet that
            // ends in this page.
            if (currentSegmentIndex === null) {
                throw new Error('Invalid page with granule position: no packets end on this page.');
            }
            endSegmentIndex = currentSegmentIndex - 1;
            const pseudopacket = {
                data: _packet_js__WEBPACK_IMPORTED_MODULE_5__/* .PLACEHOLDER_DATA */ .T,
                endPage,
                endSegmentIndex,
            };
            const nextPosition = await this.demuxer.findNextPacketStart(pseudopacket);
            if (nextPosition) {
                // Let's rewind a single step (packet) - this previous packet ensures that we'll correctly compute
                // the duration for the packet we're looking for.
                const endPosition = findPreviousPacketEndPosition(previousPages, currentPage, currentSegmentIndex);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(endPosition);
                const startPosition = findPacketStartPosition(previousPages, endPosition.page, endPosition.segmentIndex);
                if (startPosition) {
                    currentPage = startPosition.page;
                    currentSegmentIndex = startPosition.segmentIndex;
                }
                else {
                    // The page chain is broken, so we can't step back; let's just start at the next packet then
                    currentPage = nextPosition.startPage;
                    currentSegmentIndex = nextPosition.startSegmentIndex;
                    currentTimestampInSamples = this.granulePositionToTimestampInSamples(endPage.granulePosition);
                    currentTimestampIsCorrect = true;
                }
            }
            else {
                // There is no next position, which means we're looking for the last packet in the bitstream. The
                // granule position on the last page tends to be fucky, so let's instead start the search on the
                // page before that. So let's loop until we find a packet that ends in a previous page.
                while (true) {
                    const endPosition = findPreviousPacketEndPosition(previousPages, currentPage, currentSegmentIndex);
                    if (!endPosition) {
                        break;
                    }
                    const startPosition = findPacketStartPosition(previousPages, endPosition.page, endPosition.segmentIndex);
                    if (!startPosition) {
                        break;
                    }
                    currentPage = startPosition.page;
                    currentSegmentIndex = startPosition.segmentIndex;
                    if (endPosition.page.headerStartPos !== endPage.headerStartPos) {
                        endPage = endPosition.page;
                        endSegmentIndex = endPosition.segmentIndex;
                        break;
                    }
                }
            }
        }
        let lastEncodedPacket = null;
        let lastEncodedPacketMetadata = null;
        // Alright, now it's time for the final, granular seek: We keep iterating over packets until we've found the
        // one with the correct timestamp - i.e., the last one with a timestamp <= the timestamp we're looking for.
        while (currentPage !== null) {
            (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(currentSegmentIndex !== null);
            const packet = await this.demuxer.readPacket(currentPage, currentSegmentIndex);
            if (!packet) {
                break;
            }
            // We might need to skip the packet if it's a metadata one
            const skipPacket = currentPage.headerStartPos === startPosition.startPage.headerStartPos
                && currentSegmentIndex < startPosition.startSegmentIndex;
            if (!skipPacket) {
                let encodedPacket = this.createEncodedPacketFromOggPacket(packet, {
                    timestampInSamples: currentTimestampInSamples,
                    vorbisLastBlocksize: lastEncodedPacketMetadata?.vorbisBlockSize ?? null,
                }, options);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(encodedPacket);
                let encodedPacketMetadata = this.encodedPacketToMetadata.get(encodedPacket);
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(encodedPacketMetadata);
                if (!currentTimestampIsCorrect
                    && packet.endPage.headerStartPos === endPage.headerStartPos
                    && packet.endSegmentIndex === endSegmentIndex) {
                    // We know this packet end timestamp can be derived from the page's granule position
                    currentTimestampInSamples = this.granulePositionToTimestampInSamples(endPage.granulePosition);
                    currentTimestampIsCorrect = true;
                    // Let's backpatch the packet we just created with the correct timestamp
                    encodedPacket = this.createEncodedPacketFromOggPacket(packet, {
                        timestampInSamples: currentTimestampInSamples - encodedPacketMetadata.durationInSamples,
                        vorbisLastBlocksize: lastEncodedPacketMetadata?.vorbisBlockSize ?? null,
                    }, options);
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(encodedPacket);
                    encodedPacketMetadata = this.encodedPacketToMetadata.get(encodedPacket);
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(encodedPacketMetadata);
                }
                else {
                    currentTimestampInSamples += encodedPacketMetadata.durationInSamples;
                }
                lastEncodedPacket = encodedPacket;
                lastEncodedPacketMetadata = encodedPacketMetadata;
                if (currentTimestampIsCorrect
                    && (
                    // Next timestamp will be too late
                    currentTimestampInSamples > timestampInSamples
                        // This timestamp already matches
                        || encodedPacketMetadata.timestampInSamples === timestampInSamples)) {
                    break;
                }
            }
            const nextPosition = await this.demuxer.findNextPacketStart(packet);
            if (!nextPosition) {
                break;
            }
            currentPage = nextPosition.startPage;
            currentSegmentIndex = nextPosition.startSegmentIndex;
        }
        return lastEncodedPacket;
    }
    // A slower but simpler and sequential algorithm for finding a packet in a file
    async getPacketSequential(timestamp, options) {
        const release = await this.sequentialScanMutex.acquire(); // Requires exclusivity because we write to a cache
        try {
            const timestampInSamples = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .roundIfAlmostInteger */ .aI)(timestamp * this.internalSampleRate);
            timestamp = timestampInSamples / this.internalSampleRate;
            const index = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .binarySearchLessOrEqual */ .eE)(this.sequentialScanCache, timestampInSamples, x => x.timestampInSamples);
            let currentPacket;
            if (index !== -1) {
                // We don't need to start from the beginning, we can start at a previous scan point
                const cacheEntry = this.sequentialScanCache[index];
                currentPacket = this.createEncodedPacketFromOggPacket(cacheEntry.packet, {
                    timestampInSamples: cacheEntry.timestampInSamples,
                    vorbisLastBlocksize: cacheEntry.vorbisLastBlockSize,
                }, options);
            }
            else {
                currentPacket = await this.getFirstPacket(options);
                if (currentPacket && currentPacket.timestamp > timestamp) {
                    // The stream starts after the requested timestamp
                    return null;
                }
            }
            let i = 0;
            while (currentPacket && currentPacket.timestamp < timestamp) {
                const nextPacket = await this.getNextPacket(currentPacket, options);
                if (!nextPacket || nextPacket.timestamp > timestamp) {
                    break;
                }
                currentPacket = nextPacket;
                i++;
                if (i === 100) {
                    // Add "checkpoints" every once in a while to speed up subsequent random accesses
                    i = 0;
                    const metadata = this.encodedPacketToMetadata.get(currentPacket);
                    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(metadata);
                    if (this.sequentialScanCache.length > 0) {
                        // If we reach this case, we must be at the end of the cache
                        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)((0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .last */ ._g)(this.sequentialScanCache).timestampInSamples <= metadata.timestampInSamples);
                    }
                    this.sequentialScanCache.push(metadata);
                }
            }
            return currentPacket;
        }
        finally {
            release();
        }
    }
    getKeyPacket(timestamp, options) {
        return this.getPacket(timestamp, options);
    }
    getNextKeyPacket(packet, options) {
        return this.getNextPacket(packet, options);
    }
}
/** Finds the start position of a packet given its end position. */
const findPacketStartPosition = (pageList, endPage, endSegmentIndex) => {
    let page = endPage;
    let segmentIndex = endSegmentIndex;
    outer: while (true) {
        segmentIndex--;
        for (segmentIndex; segmentIndex >= 0; segmentIndex--) {
            const lacingValue = page.lacingValues[segmentIndex];
            if (lacingValue < 255) {
                segmentIndex++; // We know the last packet starts here
                break outer;
            }
        }
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(segmentIndex === -1);
        const pageStartsWithFreshPacket = !(page.headerType & 0x01);
        if (pageStartsWithFreshPacket) {
            // Fast exit: We know we don't need to look in the previous page
            segmentIndex = 0;
            break;
        }
        const previousPage = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .findLast */ .Uk)(pageList, x => x.headerStartPos < page.headerStartPos);
        if (!previousPage) {
            return null;
        }
        page = previousPage;
        segmentIndex = page.lacingValues.length;
    }
    (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(segmentIndex !== -1);
    if (segmentIndex === page.lacingValues.length) {
        // Wrap back around to the first segment of the next page
        const nextPage = pageList[pageList.indexOf(page) + 1];
        (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .assert */ .vA)(nextPage);
        page = nextPage;
        segmentIndex = 0;
    }
    return { page, segmentIndex };
};
/** Finds the end position of a packet given the start position of the following packet. */
const findPreviousPacketEndPosition = (pageList, startPage, startSegmentIndex) => {
    if (startSegmentIndex > 0) {
        // Easy
        return { page: startPage, segmentIndex: startSegmentIndex - 1 };
    }
    const previousPage = (0,_misc_js__WEBPACK_IMPORTED_MODULE_4__/* .findLast */ .Uk)(pageList, x => x.headerStartPos < startPage.headerStartPos);
    if (!previousPage) {
        return null;
    }
    return { page: previousPage, segmentIndex: previousPage.lacingValues.length - 1 };
};


/***/ },

/***/ 7039
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   BF: () => (/* binding */ readPageHeader),
/* harmony export */   H4: () => (/* binding */ MAX_PAGE_SIZE),
/* harmony export */   H9: () => (/* binding */ MAX_PAGE_HEADER_SIZE),
/* harmony export */   b0: () => (/* binding */ MIN_PAGE_HEADER_SIZE),
/* harmony export */   v5: () => (/* binding */ findNextPageHeader)
/* harmony export */ });
/* harmony import */ var _reader_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(5305);
/* harmony import */ var _ogg_misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4400);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */


const MIN_PAGE_HEADER_SIZE = 27;
const MAX_PAGE_HEADER_SIZE = 27 + 255;
const MAX_PAGE_SIZE = MAX_PAGE_HEADER_SIZE + 255 * 255;
const readPageHeader = (slice) => {
    const startPos = slice.filePos;
    const capturePattern = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
    if (capturePattern !== _ogg_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .OGGS */ .Zk) {
        return null;
    }
    slice.skip(1); // Version
    const headerType = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU8 */ .eo)(slice);
    const granulePosition = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readI64Le */ .TH)(slice);
    const serialNumber = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
    const sequenceNumber = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
    const checksum = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
    const numberPageSegments = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU8 */ .eo)(slice);
    if (numberPageSegments === 0 || slice.remainingLength < numberPageSegments) {
        // Either a page that carries nothing (and would only trip up the packet logic) or a cut-off one
        return null;
    }
    const lacingValues = new Uint8Array(numberPageSegments);
    for (let i = 0; i < numberPageSegments; i++) {
        lacingValues[i] = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU8 */ .eo)(slice);
    }
    const headerSize = 27 + numberPageSegments;
    const dataSize = lacingValues.reduce((a, b) => a + b, 0);
    const totalSize = headerSize + dataSize;
    return {
        headerStartPos: startPos,
        totalSize,
        dataStartPos: startPos + headerSize,
        dataSize,
        headerType,
        granulePosition,
        serialNumber,
        sequenceNumber,
        checksum,
        lacingValues,
    };
};
const findNextPageHeader = (slice, until, serialNumber) => {
    while (slice.filePos < until - (4 - 1)) { // Size of word minus 1
        const word = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
        const firstByte = word & 0xff;
        const secondByte = (word >>> 8) & 0xff;
        const thirdByte = (word >>> 16) & 0xff;
        const fourthByte = (word >>> 24) & 0xff;
        const O = 0x4f; // 'O'
        if (firstByte !== O && secondByte !== O && thirdByte !== O && fourthByte !== O) {
            continue;
        }
        slice.skip(-4);
        if (word === _ogg_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .OGGS */ .Zk) {
            // We have found the capture pattern
            if (serialNumber === undefined || slice.filePos + 18 > slice.end) {
                return true; // Can't check the serial number here, leave it to the caller
            }
            // Skipping other streams' pages right here is much cheaper than having the caller check each one
            slice.skip(14);
            const pageSerialNumber = (0,_reader_js__WEBPACK_IMPORTED_MODULE_0__/* .readU32Le */ .aJ)(slice);
            slice.skip(-18);
            if (pageSerialNumber === serialNumber) {
                return true;
            }
        }
        slice.skip(1);
    }
    return false;
};


/***/ },

/***/ 5098
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   T: () => (/* binding */ PLACEHOLDER_DATA),
/* harmony export */   Z: () => (/* binding */ EncodedPacket)
/* harmony export */ });
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2106);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

const PLACEHOLDER_DATA = /* #__PURE__ */ new Uint8Array(0);
/**
 * Represents an encoded chunk of media. Mainly used as an expressive wrapper around WebCodecs API's
 * [`EncodedVideoChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedVideoChunk) and
 * [`EncodedAudioChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedAudioChunk), but can also be used
 * standalone.
 * @group Packets
 * @public
 */
class EncodedPacket {
    /** Creates a new {@link EncodedPacket} from raw bytes and timing information. */
    constructor(
    /**
     * The encoded data of this packet. For any given codec, this data must adhere to the format specified in the
     * Mediabunny Codec Registry.
     */
    data, 
    /** The type of this packet. */
    type, 
    /**
     * The presentation timestamp of this packet in seconds. May be negative. Samples with negative end timestamps
     * should not be presented.
     */
    timestamp, 
    /** The duration of this packet in seconds. */
    duration, 
    /**
     * The sequence number indicates the decode order of the packets. Packet A  must be decoded before packet B if A
     * has a lower sequence number than B. If two packets have the same sequence number, they are the same packet.
     * Otherwise, sequence numbers are arbitrary and are not guaranteed to have any meaning besides their relative
     * ordering. Negative sequence numbers mean the sequence number is undefined.
     */
    sequenceNumber = -1, byteLength, sideData) {
        this.data = data;
        this.type = type;
        this.timestamp = timestamp;
        this.duration = duration;
        this.sequenceNumber = sequenceNumber;
        if (data === PLACEHOLDER_DATA && byteLength === undefined) {
            throw new Error('Internal error: byteLength must be explicitly provided when constructing metadata-only packets.');
        }
        if (byteLength === undefined) {
            byteLength = data.byteLength;
        }
        if (!(data instanceof Uint8Array)) {
            throw new TypeError('data must be a Uint8Array.');
        }
        if (type !== 'key' && type !== 'delta') {
            throw new TypeError('type must be either "key" or "delta".');
        }
        if (!Number.isFinite(timestamp)) {
            throw new TypeError('timestamp must be a number.');
        }
        if (!Number.isFinite(duration) || duration < 0) {
            throw new TypeError('duration must be a non-negative number.');
        }
        if (!Number.isFinite(sequenceNumber)) {
            throw new TypeError('sequenceNumber must be a number.');
        }
        if (!Number.isInteger(byteLength) || byteLength < 0) {
            throw new TypeError('byteLength must be a non-negative integer.');
        }
        if (sideData !== undefined && (typeof sideData !== 'object' || !sideData)) {
            throw new TypeError('sideData, when provided, must be an object.');
        }
        if (sideData?.alpha !== undefined && !(sideData.alpha instanceof Uint8Array)) {
            throw new TypeError('sideData.alpha, when provided, must be a Uint8Array.');
        }
        if (sideData?.alphaByteLength !== undefined
            && (!Number.isInteger(sideData.alphaByteLength) || sideData.alphaByteLength < 0)) {
            throw new TypeError('sideData.alphaByteLength, when provided, must be a non-negative integer.');
        }
        this.byteLength = byteLength;
        this.sideData = sideData ?? {};
        if (this.sideData.alpha && this.sideData.alphaByteLength === undefined) {
            this.sideData.alphaByteLength = this.sideData.alpha.byteLength;
        }
    }
    /**
     * If this packet is a metadata-only packet. Metadata-only packets don't contain their packet data. They are the
     * result of retrieving packets with {@link PacketRetrievalOptions.metadataOnly} set to `true`.
     */
    get isMetadataOnly() {
        return this.data === PLACEHOLDER_DATA;
    }
    /** The timestamp of this packet in microseconds. */
    get microsecondTimestamp() {
        return Math.trunc(_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .SECOND_TO_MICROSECOND_FACTOR */ .MW * this.timestamp);
    }
    /** The duration of this packet in microseconds. */
    get microsecondDuration() {
        return Math.trunc(_misc_js__WEBPACK_IMPORTED_MODULE_0__/* .SECOND_TO_MICROSECOND_FACTOR */ .MW * this.duration);
    }
    /** Converts this packet to an
     * [`EncodedVideoChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedVideoChunk) for use with the
     * WebCodecs API. */
    toEncodedVideoChunk() {
        if (this.isMetadataOnly) {
            throw new TypeError('Metadata-only packets cannot be converted to a video chunk.');
        }
        if (typeof EncodedVideoChunk === 'undefined') {
            throw new Error('EncodedVideoChunk is not available in this environment.');
        }
        return new EncodedVideoChunk({
            data: this.data,
            type: this.type,
            timestamp: this.microsecondTimestamp,
            duration: this.microsecondDuration,
        });
    }
    /**
     * Converts this packet to an
     * [`EncodedVideoChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedVideoChunk) for use with the
     * WebCodecs API, using the alpha side data instead of the color data. Throws if no alpha side data is defined.
     */
    alphaToEncodedVideoChunk(type = this.type) {
        if (!this.sideData.alpha) {
            throw new TypeError('This packet does not contain alpha side data.');
        }
        if (this.isMetadataOnly) {
            throw new TypeError('Metadata-only packets cannot be converted to a video chunk.');
        }
        if (typeof EncodedVideoChunk === 'undefined') {
            throw new Error('EncodedVideoChunk is not available in this environment.');
        }
        return new EncodedVideoChunk({
            data: this.sideData.alpha,
            type,
            timestamp: this.microsecondTimestamp,
            duration: this.microsecondDuration,
        });
    }
    /** Converts this packet to an
     * [`EncodedAudioChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedAudioChunk) for use with the
     * WebCodecs API. */
    toEncodedAudioChunk() {
        if (this.isMetadataOnly) {
            throw new TypeError('Metadata-only packets cannot be converted to an audio chunk.');
        }
        if (typeof EncodedAudioChunk === 'undefined') {
            throw new Error('EncodedAudioChunk is not available in this environment.');
        }
        return new EncodedAudioChunk({
            data: this.data,
            type: this.type,
            timestamp: this.microsecondTimestamp,
            duration: this.microsecondDuration,
        });
    }
    /**
     * Creates an {@link EncodedPacket} from an
     * [`EncodedVideoChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedVideoChunk) or
     * [`EncodedAudioChunk`](https://developer.mozilla.org/en-US/docs/Web/API/EncodedAudioChunk). This method is useful
     * for converting chunks from the WebCodecs API to `EncodedPacket` instances.
     */
    static fromEncodedChunk(chunk, sideData) {
        if (!(chunk instanceof EncodedVideoChunk || chunk instanceof EncodedAudioChunk)) {
            throw new TypeError('chunk must be an EncodedVideoChunk or EncodedAudioChunk.');
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        return new EncodedPacket(data, chunk.type, chunk.timestamp / 1e6, (chunk.duration ?? 0) / 1e6, undefined, undefined, sideData);
    }
    /** Clones this packet while optionally modifying the new packet's data. */
    clone(options) {
        if (options !== undefined && (typeof options !== 'object' || options === null)) {
            throw new TypeError('options, when provided, must be an object.');
        }
        if (options?.data !== undefined && !(options.data instanceof Uint8Array)) {
            throw new TypeError('options.data, when provided, must be a Uint8Array.');
        }
        if (options?.type !== undefined && options.type !== 'key' && options.type !== 'delta') {
            throw new TypeError('options.type, when provided, must be either "key" or "delta".');
        }
        if (options?.timestamp !== undefined && !Number.isFinite(options.timestamp)) {
            throw new TypeError('options.timestamp, when provided, must be a number.');
        }
        if (options?.duration !== undefined && !Number.isFinite(options.duration)) {
            throw new TypeError('options.duration, when provided, must be a number.');
        }
        if (options?.sequenceNumber !== undefined && !Number.isFinite(options.sequenceNumber)) {
            throw new TypeError('options.sequenceNumber, when provided, must be a number.');
        }
        if (options?.sideData !== undefined && (typeof options.sideData !== 'object' || options.sideData === null)) {
            throw new TypeError('options.sideData, when provided, must be an object.');
        }
        return new EncodedPacket(options?.data ?? this.data, options?.type ?? this.type, options?.timestamp ?? this.timestamp, options?.duration ?? this.duration, options?.sequenceNumber ?? this.sequenceNumber, options?.data?.byteLength ?? this.byteLength, options?.sideData ?? this.sideData);
    }
}


/***/ },

/***/ 5305
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Ar: () => (/* binding */ readI32Be),
/* harmony export */   B5: () => (/* binding */ readI64Be),
/* harmony export */   IM: () => (/* binding */ readU64),
/* harmony export */   IT: () => (/* binding */ readAscii),
/* harmony export */   Jk: () => (/* binding */ readF32Be),
/* harmony export */   PF: () => (/* binding */ readU32),
/* harmony export */   TH: () => (/* binding */ readI64Le),
/* harmony export */   Vv: () => (/* binding */ readU16),
/* harmony export */   _3: () => (/* binding */ readF64Be),
/* harmony export */   aJ: () => (/* binding */ readU32Le),
/* harmony export */   cN: () => (/* binding */ readU32Be),
/* harmony export */   eo: () => (/* binding */ readU8),
/* harmony export */   iH: () => (/* binding */ readI16Be),
/* harmony export */   io: () => (/* binding */ readBytes),
/* harmony export */   jo: () => (/* binding */ readAllLines),
/* harmony export */   mH: () => (/* binding */ readU16Be),
/* harmony export */   mP: () => (/* binding */ Reader),
/* harmony export */   n2: () => (/* binding */ readU24Be),
/* harmony export */   th: () => (/* binding */ readU64Be),
/* harmony export */   x$: () => (/* binding */ FileSlice)
/* harmony export */ });
/* unused harmony export readI32Le */
/* harmony import */ var _input_js__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(8416);
/* harmony import */ var _misc_js__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(2106);
/* harmony import */ var _source_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(7359);
/*!
 * Copyright (c) 2026-present, Vanilagy and contributors
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */



class Reader {
    constructor(source) {
        this.source = source;
    }
    get fileSize() {
        const size = this.source._getFileSize();
        if (size === undefined) {
            throw new Error('Reading file size too early; read required first.');
        }
        return size;
    }
    get fileSizeNonStrict() {
        return this.source._getFileSize() ?? null;
    }
    requestSlice(start, length) {
        if (this.source._disposed) {
            throw new _input_js__WEBPACK_IMPORTED_MODULE_0__/* .InputDisposedError */ .QO();
        }
        if (start < 0) {
            return null;
        }
        if (this.fileSizeNonStrict !== null && start + length > this.fileSizeNonStrict) {
            return null;
        }
        if (length === 0) {
            const buffer = new Uint8Array(0);
            return new FileSlice(buffer, (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .toDataView */ .Zc)(buffer), 0, start, start);
        }
        const end = start + length;
        const result = this.source._read(start, end, _source_js__WEBPACK_IMPORTED_MODULE_2__/* .DEFAULT_MIN_READ_POSITION */ .oV, _source_js__WEBPACK_IMPORTED_MODULE_2__/* .DEFAULT_MAX_READ_POSITION */ .el);
        if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .isThenable */ .Qg)(result)) {
            return result.then((x) => {
                if (!x) {
                    return null;
                }
                return new FileSlice(x.bytes, x.view, x.offset, start, end);
            });
        }
        else {
            if (!result) {
                return null;
            }
            return new FileSlice(result.bytes, result.view, result.offset, start, end);
        }
    }
    requestSliceRange(start, minLength, maxLength) {
        if (this.source._disposed) {
            throw new _input_js__WEBPACK_IMPORTED_MODULE_0__/* .InputDisposedError */ .QO();
        }
        if (start < 0) {
            return null;
        }
        if (this.fileSizeNonStrict !== null) {
            return this.requestSlice(start, (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .clamp */ .qE)(this.fileSizeNonStrict - start, minLength, maxLength));
        }
        else {
            const promisedAttempt = this.requestSlice(start, maxLength);
            const handleAttempt = (attempt) => {
                if (attempt) {
                    return attempt;
                }
                // The slice couldn't fit, meaning we must know the file size now
                (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .assert */ .vA)(this.fileSizeNonStrict !== null);
                return this.requestSlice(start, (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .clamp */ .qE)(this.fileSizeNonStrict - start, minLength, maxLength));
            };
            if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .isThenable */ .Qg)(promisedAttempt)) {
                return promisedAttempt.then(handleAttempt);
            }
            else {
                return handleAttempt(promisedAttempt);
            }
        }
    }
    requestEntireFile() {
        if (this.fileSizeNonStrict !== null) {
            return this.requestSlice(0, this.fileSizeNonStrict);
        }
        const CHUNK_SIZE = 1024;
        return (async () => {
            const chunks = [];
            let currentSize = 0;
            while (true) {
                if (chunks.length === 1 && this.fileSizeNonStrict !== null) {
                    // It only took one read to get to know the whole file size
                    return this.requestSlice(0, this.fileSizeNonStrict);
                }
                let slice = this.requestSliceRange(currentSize, 0, CHUNK_SIZE);
                if ((0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .isThenable */ .Qg)(slice))
                    slice = await slice;
                if (!slice || slice.length === 0) {
                    break;
                }
                const chunk = readBytes(slice, slice.length);
                chunks.push(chunk);
                currentSize += slice.length;
            }
            const joined = new Uint8Array(currentSize);
            let offset = 0;
            for (const chunk of chunks) {
                joined.set(chunk, offset);
                offset += chunk.length;
            }
            return new FileSlice(joined, (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .toDataView */ .Zc)(joined), 0, 0, currentSize);
        })();
    }
}
class FileSlice {
    constructor(
    /** The underlying bytes backing this slice. Avoid using this directly and prefer reader functions instead. */
    bytes, 
    /** A view into the bytes backing this slice. Avoid using this directly and prefer reader functions instead. */
    view, 
    /** The offset in "file bytes" at which `bytes` begins in the file. */
    offset, 
    /** The offset in "file bytes" where this slice begins. */
    start, 
    /** The offset in "file bytes" where this slice ends (exclusive). */
    end) {
        this.bytes = bytes;
        this.view = view;
        this.offset = offset;
        this.start = start;
        this.end = end;
        this.bufferPos = start - offset;
    }
    static tempFromBytes(bytes) {
        return new FileSlice(bytes, (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .toDataView */ .Zc)(bytes), 0, 0, bytes.length);
    }
    get length() {
        return this.end - this.start;
    }
    get filePos() {
        return this.offset + this.bufferPos;
    }
    set filePos(value) {
        this.bufferPos = value - this.offset;
    }
    /** The number of bytes left from the current pos to the end of the slice. */
    get remainingLength() {
        return Math.max(this.end - this.filePos, 0);
    }
    skip(byteCount) {
        this.bufferPos += byteCount;
    }
    /** Creates a new subslice of this slice whose byte range must be contained within this slice. */
    slice(filePos, length = this.end - filePos) {
        if (filePos < this.start || filePos + length > this.end) {
            throw new RangeError('Slicing outside of original slice.');
        }
        return new FileSlice(this.bytes, this.view, this.offset, filePos, filePos + length);
    }
}
const checkIsInRange = (slice, bytesToRead) => {
    if (bytesToRead < 0 || slice.filePos < slice.start || slice.filePos + bytesToRead > slice.end) {
        throw new RangeError(`Tried reading [${slice.filePos}, ${slice.filePos + bytesToRead}), but slice is`
            + ` [${slice.start}, ${slice.end}). This is likely an internal error, please report it alongside the file`
            + ` that caused it.`);
    }
};
const readBytes = (slice, length) => {
    checkIsInRange(slice, length);
    const bytes = slice.bytes.subarray(slice.bufferPos, slice.bufferPos + length);
    slice.bufferPos += length;
    return bytes;
};
const readU8 = (slice) => {
    checkIsInRange(slice, 1);
    return slice.view.getUint8(slice.bufferPos++);
};
const readU16 = (slice, littleEndian) => {
    checkIsInRange(slice, 2);
    const value = slice.view.getUint16(slice.bufferPos, littleEndian);
    slice.bufferPos += 2;
    return value;
};
const readU16Be = (slice) => {
    checkIsInRange(slice, 2);
    const value = slice.view.getUint16(slice.bufferPos, false);
    slice.bufferPos += 2;
    return value;
};
const readU24Be = (slice) => {
    checkIsInRange(slice, 3);
    const value = (0,_misc_js__WEBPACK_IMPORTED_MODULE_1__/* .getUint24 */ .dq)(slice.view, slice.bufferPos, false);
    slice.bufferPos += 3;
    return value;
};
const readI16Be = (slice) => {
    checkIsInRange(slice, 2);
    const value = slice.view.getInt16(slice.bufferPos, false);
    slice.bufferPos += 2;
    return value;
};
const readU32 = (slice, littleEndian) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getUint32(slice.bufferPos, littleEndian);
    slice.bufferPos += 4;
    return value;
};
const readU32Be = (slice) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getUint32(slice.bufferPos, false);
    slice.bufferPos += 4;
    return value;
};
const readU32Le = (slice) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getUint32(slice.bufferPos, true);
    slice.bufferPos += 4;
    return value;
};
const readI32Be = (slice) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getInt32(slice.bufferPos, false);
    slice.bufferPos += 4;
    return value;
};
const readI32Le = (slice) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getInt32(slice.bufferPos, true);
    slice.bufferPos += 4;
    return value;
};
const readU64 = (slice, littleEndian) => {
    let low;
    let high;
    if (littleEndian) {
        low = readU32(slice, true);
        high = readU32(slice, true);
    }
    else {
        high = readU32(slice, false);
        low = readU32(slice, false);
    }
    return high * 0x100000000 + low;
};
const readU64Be = (slice) => {
    const high = readU32Be(slice);
    const low = readU32Be(slice);
    return high * 0x100000000 + low;
};
const readI64Be = (slice) => {
    const high = readI32Be(slice);
    const low = readU32Be(slice);
    return high * 0x100000000 + low;
};
const readI64Le = (slice) => {
    const low = readU32Le(slice);
    const high = readI32Le(slice);
    return high * 0x100000000 + low;
};
const readF32Be = (slice) => {
    checkIsInRange(slice, 4);
    const value = slice.view.getFloat32(slice.bufferPos, false);
    slice.bufferPos += 4;
    return value;
};
const readF64Be = (slice) => {
    checkIsInRange(slice, 8);
    const value = slice.view.getFloat64(slice.bufferPos, false);
    slice.bufferPos += 8;
    return value;
};
const readAscii = (slice, length) => {
    checkIsInRange(slice, length);
    let str = '';
    for (let i = 0; i < length; i++) {
        str += String.fromCharCode(slice.bytes[slice.bufferPos++]);
    }
    return str;
};
const readAllLines = (slice, length, options) => {
    const text = _misc_js__WEBPACK_IMPORTED_MODULE_1__/* .textDecoder */ .su.decode(readBytes(slice, length));
    const lines = text.split('\n')
        .map(x => x.trim())
        .filter(x => x.length > 0 && !options?.ignore?.(x));
    return lines;
};


/***/ }

}]);
//# sourceMappingURL=2668.bundle.js.map