import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Request,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorator/roles';
import { Public } from '../../auth/decorator/public';
import { Role } from '../../generated/prisma/enums';
import {
  CreatePlayerGameProfileDto,
  UpdatePlayerGameProfileDto,
} from './dto/player-game-profile.dto';
import { PlayerGameProfilesService } from './player-game-profiles.service';

@ApiTags('Player Game Profiles')
@Controller({ path: 'users/me/game-profiles', version: '1' })
@ApiBearerAuth('accessToken')
@Roles(Role.PLAYER)
export class MyPlayerGameProfilesController {
  constructor(private readonly profiles: PlayerGameProfilesService) {}

  @Get()
  list(@Request() req: any) {
    return this.profiles.listMine(req.user.id);
  }

  @Post()
  create(@Request() req: any, @Body() dto: CreatePlayerGameProfileDto) {
    return this.profiles.create(req.user.id, dto);
  }

  @Get(':gameId/rating-history')
  history(@Request() req: any, @Param('gameId', ParseIntPipe) gameId: number) {
    return this.profiles.history(req.user.id, gameId);
  }

  @Get(':gameId')
  get(@Request() req: any, @Param('gameId', ParseIntPipe) gameId: number) {
    return this.profiles.getMine(req.user.id, gameId);
  }

  @Patch(':gameId')
  update(
    @Request() req: any,
    @Param('gameId', ParseIntPipe) gameId: number,
    @Body() dto: UpdatePlayerGameProfileDto,
  ) {
    return this.profiles.update(req.user.id, gameId, dto);
  }

  @Delete(':gameId')
  archive(@Request() req: any, @Param('gameId', ParseIntPipe) gameId: number) {
    return this.profiles.archive(req.user.id, gameId);
  }
}

@ApiTags('Player Game Profiles')
@Controller({ path: 'players/:playerId/game-profiles', version: '1' })
export class PublicPlayerGameProfilesController {
  constructor(private readonly profiles: PlayerGameProfilesService) {}

  @Get()
  @Public()
  list(@Param('playerId', ParseIntPipe) playerId: number) {
    return this.profiles.listPublic(playerId);
  }

  @Get(':gameId')
  @Public()
  get(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Param('gameId', ParseIntPipe) gameId: number,
  ) {
    return this.profiles.getPublic(playerId, gameId);
  }
}
