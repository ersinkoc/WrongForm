# 0156 — Düzenleyici girişi ve alan modülleri

Durum: Kabul edildi

## Bağlam

Form kütüphanesinden gerçek bir taslak açılabilmeli. Eklenti alanları düzenleyici canvas'ında ortak renderer üzerinden gösterilir.

## Karar

- Form ayrıntısından `/admin/forms/:formId/builder` tam belge gezinmesiyle açılır. Belgenin import map'i etkin kuruluşun `builder` ve `runtime` girişlerini içerir. Ortak React ve UI modülleri mevcut map üzerinden paylaşılır.
- Formun okuma ve düzenleme izinleri mevcut workspace yetkilerinden alınır. Alan tipi kaydı eklenti girişinden gelir. Katalog izinli türleri, etiketleri ve varsayılan değerleri sağlar.
- Standart Docker dağıtımı `core-fields` eklentisini içerir. Kurulum aynı kilit dosyası üzerinden eklentiyi yükler.
- İlk akış alan ekleme, etiket düzenleme ve kayıt durumunu kapsar. Diğer alan türleri, sürükle-bırak, detaylı inspector ve yayın kendi görevleriyle ilerler.

## Sonuçlar

Görsel düzenleyici ve form doldurma ekranı aynı alan tanımı ve renderer'ı kullanabilir.
