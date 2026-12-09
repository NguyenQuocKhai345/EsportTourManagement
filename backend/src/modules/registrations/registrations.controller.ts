import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorator/roles';
import { Role } from '../../generated/prisma/enums';
import { ResponseMessage } from '../../format-response/success/message-decorator';
import {
  CategoryAiReviewListQueryDto,
  RegistrationListQueryDto,
  ReviewRegistrationDto,
  SubmitRegistrationDto,
} from './dto/registration.dto';
import { RegistrationsService } from './registrations.service';
import { RegistrationAiReviewService } from './registration-ai-review.service';

@ApiTags('Registrations')
@ApiBearerAuth('accessToken')
@Controller({ version: '1' })
export class RegistrationsController {
  constructor(
    private readonly registrationsService: RegistrationsService,
    private readonly registrationAiReviewService: RegistrationAiReviewService,
  ) {}

  @Post('teams/:teamId/registration')
  @Roles(Role.PLAYER, Role.BTC, Role.ADMIN)
  @ResponseMessage('Nộp hồ sơ đăng ký tham gia giải đấu thành công')
  @ApiOperation({ summary: 'Captain nộp đơn đăng ký giải đấu cho đội của mình (BE010)' })
  @ApiResponse({ status: 201, description: 'Nộp hồ sơ đăng ký thành công' })
  submit(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Req() req: any,
    @Body() body: SubmitRegistrationDto,
  ) {
    return this.registrationsService.submit(teamId, req.user.id, body);
  }

  @Post('teams/:teamId/registration/withdraw')
  @Roles(Role.PLAYER, Role.BTC, Role.ADMIN)
  @ResponseMessage('Rút đơn đăng ký tham gia giải đấu thành công')
  @ApiOperation({ summary: 'Captain rút đơn đăng ký khi hồ sơ còn đang chờ duyệt' })
  withdraw(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Req() req: any,
  ) {
    return this.registrationsService.withdraw(teamId, req.user.id);
  }

  @Get('tournaments/:tournamentId/registrations')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage('Lấy danh sách hồ sơ đăng ký thành công')
  @ApiOperation({ summary: 'BTC/Admin xem danh sách hồ sơ đăng ký của giải đấu (BE011)' })
  list(
    @Param('tournamentId', ParseIntPipe) tournamentId: number,
    @Query() query: RegistrationListQueryDto,
    @Req() req: any,
  ) {
    return this.registrationsService.list(
      tournamentId,
      query,
      req.user.id,
      req.user.role,
    );
  }

  @Get('registrations/:id')
  @ResponseMessage('Lấy thông tin chi tiết hồ sơ đăng ký thành công')
  @ApiOperation({ summary: 'Xem chi tiết hồ sơ đăng ký (BTC, Admin hoặc Captain của đội)' })
  getById(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ) {
    return this.registrationsService.getById(id, req.user.id, req.user.role);
  }

  @Post('categories/:categoryId/registration-ai-reviews')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage(
    'AI đánh giá và xếp hạng đề xuất các hồ sơ chờ duyệt thành công (chỉ mang tính tham khảo)',
  )
  @ApiOperation({
    summary:
      'BTC/Admin chủ động yêu cầu AI đánh giá, xếp hạng và đề xuất các đội PENDING phù hợp nhất cho hạng mục (AI002)',
  })
  @ApiResponse({
    status: 201,
    description:
      'Trả về bảng xếp hạng điểm phù hợp (fitScore), đề xuất APPROVE/REVIEW/REJECT theo suất trống và lưu kết quả tham khảo; AI không tự duyệt',
  })
  requestCategoryAiReview(
    @Param('categoryId', ParseIntPipe) categoryId: number,
    @Req() req: any,
  ) {
    return this.registrationAiReviewService.reviewCategoryPendingRegistrations(
      categoryId,
      req.user,
    );
  }

  @Get('categories/:categoryId/registration-ai-reviews')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage('Lấy lịch sử AI đánh giá hồ sơ của hạng mục thành công')
  @ApiOperation({
    summary:
      'BTC/Admin xem danh sách lịch sử các lần chạy AI002 của hạng mục kèm cờ isStale/staleReasons (AI002 Phase 3)',
  })
  listCategoryAiReviewRuns(
    @Param('categoryId', ParseIntPipe) categoryId: number,
    @Query() query: CategoryAiReviewListQueryDto,
    @Req() req: any,
  ) {
    return this.registrationAiReviewService.listCategoryReviewRuns(
      categoryId,
      req.user,
      query,
    );
  }

  @Get('categories/:categoryId/registration-ai-reviews/:requestId')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage('Lấy chi tiết lần chạy AI đánh giá hồ sơ thành công')
  @ApiOperation({
    summary:
      'BTC/Admin xem chi tiết 1 lần chạy AI002 theo requestId kèm trạng thái live và cờ isStale (AI002 Phase 3)',
  })
  getCategoryAiReviewRun(
    @Param('categoryId', ParseIntPipe) categoryId: number,
    @Param('requestId') requestId: string,
    @Req() req: any,
  ) {
    return this.registrationAiReviewService.getCategoryReviewRunByRequestId(
      categoryId,
      requestId,
      req.user,
    );
  }

  @Post('registrations/:id/approve')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage('Phê duyệt hồ sơ đăng ký thành công')
  @ApiOperation({ summary: 'BTC/Admin phê duyệt hồ sơ đăng ký với kiểm soát quota maxTeams (BE011)' })
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: ReviewRegistrationDto,
  ) {
    return this.registrationsService.approve(
      id,
      req.user.id,
      req.user.role,
      body,
    );
  }

  @Post('registrations/:id/reject')
  @Roles(Role.BTC, Role.ADMIN)
  @ResponseMessage('Từ chối hồ sơ đăng ký thành công')
  @ApiOperation({ summary: 'BTC/Admin từ chối hồ sơ đăng ký của đội (BE011)' })
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: ReviewRegistrationDto,
  ) {
    return this.registrationsService.reject(
      id,
      req.user.id,
      req.user.role,
      body,
    );
  }
}
