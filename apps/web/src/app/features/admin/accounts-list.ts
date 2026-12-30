import { httpResource } from '@angular/common/http';
import { Component } from '@angular/core';
import type { AdminAccounts } from '@vynlist/shared';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { formatDate } from '../../shared/text';
import { PersonRow } from '../people/person-row';

/** Who has an account (ADM-9). */
@Component({
  selector: 'app-accounts-list',
  imports: [LoadError, PersonRow, SkeletonRows],
  template: `<section class="glass box grid gap-3.5">
    <h2 class="title-2" id="accounts-heading">Cuentas</h2>
    @if (accounts.hasValue()) {
      <table class="w-full text-left" aria-labelledby="accounts-heading">
        <thead>
          <tr class="border-b border-line text-[0.875rem] text-ink-2">
            <th scope="col" class="py-2 font-medium">Persona</th>
            <th scope="col" class="py-2 pl-3 font-medium">Rol</th>
            <th scope="col" class="hidden py-2 pl-3 font-medium md:table-cell">Alta</th>
          </tr>
        </thead>
        <tbody>
          @for (account of accounts.value().accounts; track account.username) {
            <tr class="border-b border-line last:border-0">
              <th scope="row" class="font-normal"><app-person-row [person]="account" /></th>
              <td class="py-2 pl-3">
                {{ account.role === 'admin' ? 'Administración' : 'Invitado' }}
                @if (!account.confirmed) {
                  <small class="block text-[0.875rem] text-ink-2">Falta confirmar el email</small>
                }
              </td>
              <td class="hidden py-2 pl-3 md:table-cell">{{ date(account.createdAt) }}</td>
            </tr>
          }
        </tbody>
      </table>
    } @else if (accounts.isLoading()) {
      <app-skeleton-rows [count]="3" />
    } @else {
      <app-load-error heading="No pudimos cargar las cuentas" (retry)="accounts.reload()" />
    }
  </section>`,
})
export class AccountsList {
  protected readonly accounts = httpResource<AdminAccounts>(() => '/api/admin/platform/accounts');
  protected readonly date = formatDate;
}
