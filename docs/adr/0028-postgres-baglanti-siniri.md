# 0028 — Postgres bağlantı sınırı

Durum: Kabul edildi

## Bağlam

Kernel, tenant ve platform sorgularını iki farklı Postgres rolüyle yürütür. Havuz, transaction'ların fiziksel bağlantılarını yeniden kullanabilir.

## Karar

Postgres adaptörü kernel'in parametreli sorgu ve transaction arayüzünü uygular. Kernel havuzları kullanıma açmadan önce oturum rolleri ve ilgili yetkileri denetler. Tenant ayarı transaction yereldir. Sorgu nesnesi callback ömrüyle sınırlıdır.

## Sonuçlar

Uygulama rolü BYPASSRLS kimliğiyle açılamaz. Platform bağlantısı ayrı doğrulanır ve izinli çekirdek işlemlerine açılır.

Başlangıç sürücüsü postgres.js 4.1.0'dır. 4.2.0 ilk doğrulamada pnpm'in yayın yaşı kontrolünü geçmedi. Uygun olduğunda kilit dosyası normal doğrulamayla güncellenebilir.
