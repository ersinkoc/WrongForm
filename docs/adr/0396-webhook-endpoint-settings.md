# ADR 0396 — Webhook endpoint ayarları

Durum: Kabul edildi

## Bağlam

Webhook kurulumu, tenant tarafından yapılandırılan bir HTTPS adresine iş olaylarını iletir. Sır paylaşımı ve endpoint kapsamını değiştirme işlemleri denetlenebilir olmalıdır.

## Karar

`webhooks:manage` yetkilisi bir tenant endpoint'i oluşturur ve form ile olay kapsamını seçer. Endpoint önce duraklatılmış açılır. Arşivleme geri alınabilir ve kayıtları korur. Etkinleştirme ayrıca kaydedilir.

İmza sırrı rastgele üretilir ve aynı işlemde şifreli tenant deposuna yazılır. Oluşturma veya aynı idempotent isteğin tekrarı sırrı döndürür. Listeleme, düzenleme ve denetim olayları sır taşımaz. Endpoint değişiklikleri güncel revizyon ister.

Dış olay gövdesi, form kimliklerini ve olayın izinli alanlarını taşır. Ham form yanıtları, doğrulanmış iletişim değerleri ve dolduran meta verileri kapsam dışıdır.

## Sonuçlar

Alıcı, imzalanmış tenant olay kimliğini kullanabilir. Bağlantı ve imza yönetimi etkinleşmeden önce hazırlanabilir.
