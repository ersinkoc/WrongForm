# ADR 0601 — Builder sohbetinde eski görüşme alıntıları

Durum: Kabul edildi

## Bağlam

Model bağlamındaki son altı tur uzun görüşmenin daha önce kararlaştırılmış alan ve akış ayrıntılarını kaçırabiliyor.

## Karar

Sunucu eski turları yeni soruyla ortak sözcüklerine göre sıralar. Eşitlikte yakın tur önce seçilir. En çok altı turun soru ve yanıtının ilk 180 karakteri JSON alıntısı olarak, kronolojik sırada verilir. Son altı tur alıntının ardından kendi rolleriyle gelir. Üçüncü sohbet istemi alıntıları bağlam olarak kullanır.

## Sonuçlar

Ek bağlam her istek için deterministik hazırlanır. Kayıtlı görüşme ve önceki mesajları saklayan tablo değişmez. Ayrı model çağrısı gerekmez.
