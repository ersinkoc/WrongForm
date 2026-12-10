# ADR 1280 — Paketlenmiş otomatik PDF üretim süresini ölç

Durum: Kabul edildi

## Bağlam

1.0 çıkışında beş sayfalık otomatik A4 PDF için sıcak Chromium havuzunda P95 üç saniyenin altında olmalıdır. Görsel karşılaştırmalar bu süreyi ölçmez.

## Karar

Geçici Compose kurulumu, gerçek uygulama ve renderer imajlarıyla sentetik bir yanıtı yayımlanmış formdan alır. Bir ısınma üretiminin ardından 20 ayrı belge istenir. Her ölçüm oluşturma isteğiyle başlar ve özel PDF indirmesiyle biter. Bütün çıktılarda beş A4 sayfası doğrulanır. En yakın sıra yöntemiyle P95 hesaplanır. Ham örnekler, P95 ve eşik JSON raporuna yazılır.

## Sonuçlar

Ölçüme sıralama, işçi, Chromium, saklama ve indirme süresi dahildir. Ölçüm kanıtı kullanılan imajlarla birlikte incelenir.

Geçici renderer anahtarı yalnız operatörün girebildiği test dizininde oluşturulur. Compose bu dosyayı uygulama ve renderer'a salt okunur sır olarak bağlar. Bağlanan dosya farklı kullanıcı kimlikleriyle çalışan süreçler tarafından okunabilir.
