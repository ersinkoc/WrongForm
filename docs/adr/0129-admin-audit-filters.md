# 0129 — Yönetimde denetim filtreleri

Durum: Kabul edildi

## Bağlam

Denetim API'si kayıtları aktör, eylem, zaman ve özneyle daraltabiliyor. Yönetim ekranı büyüyen geçmişi sırayla sayfalıyor.

## Karar

Ekran mevcut `audit:read` ucunun filtrelerini sunar. Girilen yerel zaman ISO UTC'ye çevrilir. Formdaki düzenleme uygulandığında ilk sayfa istenir. Devam istekleri uygulanan filtreyi kullanır ve kuruluş değişiminde form sıfırlanır.

## Sonuçlar

Filtre ve sayfalama durumu ekran içinde tutulur. Sonuç sorguları etkin tenant'a bağlı SDK istemcisiyle yapılır. Birleşik koşul, sayfa geçişi ve kuruluş ayrımı gerçek PostgreSQL ve Chromium ile sınanır.
