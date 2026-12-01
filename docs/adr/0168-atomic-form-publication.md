# 0168 — Değişmez form yayını

Durum: Kabul edildi

## Bağlam

Taslak denetimi sürüm oluşturmaz. Yayın, doğrulanan şemayı ve ona gerekli eklentilerin kurulu sürümlerini birlikte kaydetmelidir.

## Karar

Yayın yetkisi çalışma alanında denetlenir. Form satırı kilitlenir. İstemci beklediği taslak revizyonunu verirse eşleşmesi gerekir. Etkin formun kayıtlı taslağı denetlenir, önceki veri anahtarlarıyla karşılaştırılır ve `form.beforePublish` katkıları alınır. Çekirdek hatalar korunur. Hata varsa 422 döner ve yazım yapılmaz.

Etkin kurulum kataloğundan şemada belirtilen eklentiler, kayıtlı alanlar, doğrulayıcılar ve analiz edilen ifade çağrılarının sahipleri, kurulum bağımlılıklarıyla beraber çözülür. Açık sürüm aralıkları doğrulanır. Kilit bu eklentilerin kesin sürümlerini taşır. Şemanın anahtar sırası sabitlenerek SHA-256 özeti oluşturulur.

Sürüm kaydı, formun güncel sürüm işaretçisi ve `form.published` olayı tek Postgres işleminde yazılır. Aynı idempotency anahtarı aynı sürümü döndürür.

## Sonuçlar

Taslak revizyonu ve önceki sürümler korunur. Kapanmış formun durumu yayınla değiştirilemez. Public form yüzeyi Faz 3 kapsamında açılır.
