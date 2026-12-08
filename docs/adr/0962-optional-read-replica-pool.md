# ADR 0962 — İsteğe bağlı PostgreSQL okuma replikası

Durum: Kabul edildi

## Bağlam

Belirli tenant okumaları birincilin sorgu yükünü artırır. Uygulama birincildeki yetki ve yazma denetimlerini korurken aynı kümenin okuma replikasını kullanabilmelidir.

## Karar

Kurulum `database.readUrl` ile bir fiziksel replika seçebilir. Havuz, bağlantıyı kullanan işlemde doğrudan `wrongform_app` rolünü, veritabanını, küme kimliğini ve kurtarma durumunu doğrular. Birincilin WAL konumuna yetişen replika hazırdır. Gerideki replikanın son işlem kaydı birincil saatine göre on saniyeden eskiyse birincil kullanılır.

Replika sorguları tenant kapsamlı, `REPEATABLE READ, READ ONLY` işlemlerde çalışır. İzin denetimleri birincilde kalır. Replika hazır değilse ya da bağlantı veya kurtarma çakışmasıyla işlem kapanırsa çağıran birincilde yeni bir okuma deneyebilir. Diğer sorgu hataları çağırana döner. Bağlantı açma süresi bir saniyeyle sınırlıdır.

## Sonuçlar

Ayarı olmayan kurulumlar var olan birincil havuzları kullanır. Salt okunur işlemdeki yan etkilerin yeniden çalıştırılabileceğine çağıran karar verir. Bağlantı adresleri ve rol bilgileri istek sonucunda gösterilmez.
