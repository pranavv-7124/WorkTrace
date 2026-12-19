import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';

@Module({ imports: [OrganizationsModule], controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
