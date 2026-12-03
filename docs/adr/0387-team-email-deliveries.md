# ADR 0387 — Ekip e-postalarının bağımsız teslimi

Durum: Kabul edildi

## Bağlam

Bir yanıtın ekip bildiriminde aynı kişi kullanıcı, rol ve açık adres üzerinden birden çok kez seçilebilir. Bir alıcının geçici SMTP hatası diğerlerinin teslimini etkilememelidir.

## Karar

Başarılı yanıt olayı, yayımlanmış ayarlardan etkin tenant üyelerini ve açık adresleri çözer. Adres büyük küçük harften bağımsız tekilleştirilir. Her adres için ayrı çekirdek outbox olayı oluşur. Alıcı adresi ve kimliği tenant, gönderi ve teslim kimliğine bağlı biçimde şifrelenir.

Üye tesliminde güncel üyelik ve form çalışma alanında yanıt okuma yetkisi aranır. Hassas ve bileşik alanlar çıkarılır. Yanıt kopyası yalnız uygun üyeye ve yayında açıkça istendiyse eklenir. Açık adresler sayıyı, form adını ve oturum gerektiren gelen kutusu bağlantısını alır.

## Sonuçlar

SMTP yeniden denemeleri alıcı bazındadır. Yönetim arayüzü mevcut olay teslim kaydını ve gönderim veya atlama sonucunu okur.
