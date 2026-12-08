# ADR 0827 — Düzeltme talebinin yayın kapsamı

Durum: Kabul edildi

## Bağlam

Düzeltme isteği oluşturulurken özgün yayındaki düzenlenebilir alanlar ve doğrulanmış alıcı kontrol edilir. Bu aşamada yanıt değerlerine ihtiyaç yoktur.

## Karar

Yönetim ve akış inceleme hazırlığı, özgün yayın bağlamını ve alan kilitlerini değer kolonlarından ayrı yükler. Yayın sürümü, eklenti kapsamı, alıcı ve revizyon denetimleri korunur. Var olan düzenleme bağlantısı kullanıldığında ilgili değer akışı uygulanır.

## Sonuçlar

Şifreli yanıt da aynı alan seçimiyle düzeltme kapsamına alınabilir. Hazırlıkta veri anahtarı istenmez ve hassas okuma olayı üretilmez.
