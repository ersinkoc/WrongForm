# 0099 — Tenant eklenti etkinliği ve ayarları

Durum: Kabul edildi

## Bağlam

Tenant tercihi, sürüm güncellemesi veya bağımlılık nedeniyle bir süre uygulanamayabilir. Yönetim API'si sürüm ve kapsam bilgisiyle çalışırken platform ayarlarını ve sır içeriğini korumalı.

## Karar

Saklanan tercih ile çalışma zamanı etkinliğini ayır. Etkinliği hazır kurulum ve tenant bağımlılık zinciri üzerinden hesapla. Yönetim yazımlarını tenant satırı ve katalog kilitleriyle sırala. Yapılandırmayı çalışan adayın vld şemasıyla doğrula. Sır yazımını tenant ve manifest kapsamına bağlayıp mevcut anahtar halkasıyla şifrele. Değişiklik olayları aynı transaction'da yalnız eklenti kimliği ve sürümünü taşır.

## Sonuçlar

Bekleyen sürümler tenant kayıtlarını silmeden çalışma zamanından çıkar. Kapatma ayarları korur. Tenant yöneticisi yalnız kendi tenant'ının tercihini, ayar girdisini ve sır doluluk durumunu görür.
