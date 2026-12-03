# ADR 0386 — Dolduran kişiye alındı e-postası

Durum: Kabul edildi

## Bağlam

Alındı e-postası form yanıtının kaydıyla aynı kullanıcı deneyimine aittir. Teslim sorunu yanıtın kaydını etkilememelidir.

## Karar

Çekirdek outbox tüketicisi başarılı `submission.created` olayında gönderinin sabit yayın ayarlarını okur. Etkin alındı ayarı adresi belirtilen üst düzey e-posta alanından veya ayar yoksa saklanmış dolduran adresinden seçer. Geçersiz ya da boş adres teslim oluşturmaz. Yanıt kopyası yalnız seçilen adres oturumda doğrulanmışsa düz metin olarak eklenir. Kopya en çok 100 skaler yanıtı ve değer başına 512 karakteri içerir. Hassas ve bileşik değerler, dosyalar ve PDF bu e-postaya eklenmez.

Mevcut teslim kaydı kuyruk durumunu ve deneme sayısını tutar. Başarılı tüketim tekrarları atlanır. Ağ teslimi ve tüketim kaydı farklı sistemlere ait olduğundan kesinti sonrası tekrar teslim mümkündür.

## Sonuçlar

Form kapalı alındı ayarıyla çalışır. Teslim hatası kuyruktan görülebilir ve yanıtı geri almaz.
