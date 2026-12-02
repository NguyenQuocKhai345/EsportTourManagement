import { Module } from '@nestjs/common';
import {
  MyPlayerGameProfilesController,
  PublicPlayerGameProfilesController,
} from './player-game-profiles.controller';
import { PlayerGameProfilesService } from './player-game-profiles.service';

@Module({
  controllers: [
    MyPlayerGameProfilesController,
    PublicPlayerGameProfilesController,
  ],
  providers: [PlayerGameProfilesService],
  exports: [PlayerGameProfilesService],
})
export class PlayerGameProfilesModule {}
