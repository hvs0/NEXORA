import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
  HttpException,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createReadStream, statSync } from 'fs';
import { Public } from '../../common/decorators/auth.decorators';
import { AuthClient, ClientAuth, ClientAuthGuard, CurrentClient } from '../clients/client-auth';
import { CreateTransferDto, ListTransfersQueryDto } from './transfers.dto';
import { MAX_CHUNK_BYTES, TransfersService } from './transfers.service';

const CLIENT_HEADER = { name: 'Authorization', description: 'Client <clientId>:<secret> (issued at pairing)' };

/**
 * Transfer endpoints are authenticated by paired-client credentials, not user JWTs, so the
 * phone and the laptop can run offline-capable flows without a fresh login per transfer.
 */
@ApiTags('transfers')
@Public()
@ClientAuth()
@UseGuards(ClientAuthGuard)
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Post()
  @ApiHeader(CLIENT_HEADER)
  @ApiOperation({ summary: 'Create a transfer session from this client to a paired receiver' })
  create(@CurrentClient() client: AuthClient, @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })) dto: CreateTransferDto) {
    return this.transfers.create(client, dto);
  }

  @Get()
  @ApiHeader(CLIENT_HEADER)
  @ApiOperation({ summary: 'List transfers this client sent or received (paginated)' })
  list(@CurrentClient() client: AuthClient, @Query(new ValidationPipe({ transform: true })) query: ListTransfersQueryDto) {
    return this.transfers.list(client, query.page, query.limit);
  }

  @Get(':id')
  @ApiHeader(CLIENT_HEADER)
  get(@CurrentClient() client: AuthClient, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.get(client, id);
  }

  @Post(':id/connect')
  @ApiHeader(CLIENT_HEADER)
  @HttpCode(HttpStatus.OK)
  connect(@CurrentClient() client: AuthClient, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.connect(client, id);
  }

  @Post(':id/pause')
  @ApiHeader(CLIENT_HEADER)
  @HttpCode(HttpStatus.OK)
  pause(@CurrentClient() client: AuthClient, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.pause(client, id);
  }

  @Post(':id/resume')
  @ApiHeader(CLIENT_HEADER)
  @HttpCode(HttpStatus.OK)
  resume(@CurrentClient() client: AuthClient, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.resume(client, id);
  }

  @Post(':id/cancel')
  @ApiHeader(CLIENT_HEADER)
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentClient() client: AuthClient, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.cancel(client, id);
  }

  /** Current byte offset for a file; a client calls this after reconnecting and resumes from it. */
  @Get(':id/files/:fileId/offset')
  @ApiHeader(CLIENT_HEADER)
  offset(
    @CurrentClient() client: AuthClient,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.transfers.fileOffset(client, id, fileId);
  }

  /**
   * Raw octet-stream chunk. `offset` must equal the server's byte count for the file.
   * Body is read with a hard cap, so a client cannot exhaust memory.
   */
  @Put(':id/files/:fileId/chunks')
  @ApiHeader(CLIENT_HEADER)
  @HttpCode(HttpStatus.OK)
  async chunk(
    @CurrentClient() client: AuthClient,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Query('offset') offsetRaw: string,
    @Req() req: Request,
  ) {
    if (!/^\d{1,16}$/.test(offsetRaw ?? '')) {
      throw new BadRequestException('offset query parameter must be a non-negative integer');
    }
    const declared = Number(req.headers['content-length']);
    if (!Number.isFinite(declared)) {
      throw new HttpException('Content-Length is required', 411);
    }
    if (declared > MAX_CHUNK_BYTES) {
      // Read and discard the oversized body first. Responding while the client is still sending
      // makes Node reset the socket, so the client would see ECONNRESET instead of the 413.
      if (declared <= MAX_DRAIN_BYTES) await discardBody(req, declared);
      throw new PayloadTooLargeException(`Chunk exceeds ${MAX_CHUNK_BYTES} bytes`);
    }
    const data = await readBody(req, declared);
    return this.transfers.uploadChunk(client, id, fileId, BigInt(offsetRaw), data);
  }

  /** Streams a verified file to the receiver. Supports HTTP Range for resumable downloads. */
  @Get(':id/files/:fileId/content')
  @ApiHeader(CLIENT_HEADER)
  async content(
    @CurrentClient() client: AuthClient,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.transfers.prepareDownload(client, id, fileId);
    const size = statSync(file.path).size;
    if (size !== file.size) {
      throw new BadRequestException('Stored file size does not match metadata');
    }
    const range = parseRange(req.headers.range, size);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('ETag', `"${file.sha256}"`);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    if (range === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    res.status(range ? 206 : 200);
    if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    createReadStream(file.path, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
  }
}

/** Upper bound on how much of a rejected body we are willing to read and throw away. */
const MAX_DRAIN_BYTES = 32 * 1024 * 1024;

async function discardBody(req: Request, declared: number): Promise<void> {
  let seen = 0;
  for await (const part of req) {
    seen += (part as Buffer).length;
    if (seen >= declared) break;
  }
}

async function readBody(req: Request, declared: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const part of req) {
    const buf = part as Buffer;
    total += buf.length;
    if (total > declared) {
      throw new PayloadTooLargeException('Body larger than declared Content-Length');
    }
    chunks.push(buf);
  }
  if (total !== declared) {
    throw new BadRequestException('Body shorter than declared Content-Length');
  }
  return Buffer.concat(chunks, total);
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}
