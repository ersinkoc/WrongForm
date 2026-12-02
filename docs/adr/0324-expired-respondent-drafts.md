# ADR 0324 — Süresi dolmuş doldurma taslaklarının temizliği

Durum: Kabul edildi

## Bağlam

Süresi dolan doldurma oturumu artık açılmaz. Taslak ve doğrulama kaydı depolamada kalır. Depolama temizliği için kapsam ve açık izin gerekir.

## Karar

Varsayılanı kapalı `maintenance.pruneRespondentRecords` ayarı, UTC 04.00'te günlük `core.respondents.retention` işini etkinleştirir. Her çalıştırmanın sabit kesim zamanı veritabanı saatinden 720 saat geridir. Oturum ve kayıt bitiş zamanı bu kesime eşit veya daha eski olan taslaklar ve doğrulama kayıtları silinir.

İş yalnız yetkili platform worker bağlamında çalışır. İlgili oturum ve kayıt küçük gruplar hâlinde kilitlenir. Başka bir işlemde kilitli satırlar sonraki çalıştırmaya bırakılabilir. Gönderilmiş yanıtlar ve oturum kayıtları bu işin kapsamı dışındadır.

## Sonuçlar

Etkin kurulumlarda süresi dolan taslak ve doğrulama verisinin depolama süresi sınırlanır. İş hem kurulum ayarına hem süreye bağlıdır.
