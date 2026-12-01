# 0175 — Önizlemede form akışını dene

Durum: Kabul edildi

## Bağlam

Sayfa şeridi, düzenleyen kişinin belirli bir sayfayı denemesini sağlıyor. Bir formu baştan sona doldururken geçerli olan zorunluluk, dallanma ve geri gezinme de önizlemede denenebilmelidir.

## Karar

- Önizlemede etkin sayfayı inceleme ve form akışını baştan deneme arasında geçilir. Tek sayfalı form aynı akışta doldurulup denenebilir.
- Akış motorun ilk görünür sayfasında başlar. İleri ve geri motorun sayfa gezinmesini kullanır. Akışın sonunda motor tüm gönderimi yerel olarak doğrular ve sonucu gösterir.
- Sayfa incelemesi ve akış arasında geçmek ile önizlemeyi sıfırlamak ayrı deneme oturumu başlatır. Cihaz genişliği mevcut deneme oturumunu korur.

## Sonuçlar

Gönderim, taslak işlemi veya dış ağ isteği olmadan koşullu gezinme ve doğrulama denenebilir.
