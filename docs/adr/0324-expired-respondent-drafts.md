# ADR 0324 — Süresi dolmuş doldurma taslaklarının temizliği

Durum: Önerildi

## Bağlam

Süresi dolan doldurma oturumu artık açılmaz. Taslak ve doğrulama kaydı depolamada kalır. Depolama temizliği için kapsam ve açık izin gerekir.

## Karar

Kurulum yöneticisi temizliği açıkça etkinleştirebilir. İş yalnız oturumu ve kendi süresi en az 30 gün önce dolmuş doldurma taslaklarını ve doğrulama kayıtlarını siler. Boşta kaldıkça küçük gruplarla yinelenir. Gönderilmiş yanıtlar ve oturum kayıtları bu işin kapsamı dışındadır.

## Sonuçlar

Etkin kurulumlarda süresi dolan taslak ve doğrulama verisinin depolama süresi sınırlanır. İş hem kurulum ayarına hem süreye bağlıdır.
