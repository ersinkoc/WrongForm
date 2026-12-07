# ADR 0642 — Dijitalleştirme PDF'sini özel çalışma alanına yükle

Durum: Kabul edildi

## Bağlam

Kullanıcı yeni form oluştururken kaynak PDF'yi henüz bir forma bağlayamaz. Arka plan çalışanının kaynağa aynı çalışma alanı kapsamıyla erişmesi gerekir.

## Karar

Kuruluş AI ve çalışma alanı form oluşturma izinleriyle en çok 20 MiB PDF kabul edilir. Mevcut dosya tanıma, özel depo, bütünlük ve tarama akışı kullanılır. AI dosyasının sahibi çalışma alanıdır. Sunucu dış yanıtta dosya kimliği, adı, boyutu ve tarama durumunu verir.

## Sonuçlar

Yalnız temiz kaynaklar işlem için okunur. Aynı kuruluşun başka alanından veya geçmişte yetkili bir kimlikten kaynak okunmaz.
