# 0148 — Renderer ızgarası ve alan kabuğu

Durum: Kabul edildi

## Bağlam

Aynı form alanları dar bir form sayfasında veya builder canvas'ında ve sağdan sola dillerde çizilir.

## Karar

- Alanlar şema sırasına göre tek CSS grid içinde anahtarlarını korur. Yerleşim, kullanılabilir genişlik 40 rem ve üzerindeyken mantıksal 12 kolonu kullanır. Dar yerleşim alanları şema sırasıyla tek kolonda gösterir.
- Açık başlangıç, alanın 12 kolon içinde sığacağı son başlangıca kadar alınır. Bir alan mevcut satırda sığmazsa, önceki alanla çakışırsa veya `newRow` isterse yeni satıra geçer. İçerik sırası ve klavye sırası her genişlikte aynı kalır.
- Alan kabuğu ortak `Field` bileşenini kullanır. Eklentiye kararlı kontrol kimliği, etiket kimliği ve mevcut açıklama ve hata için erişilebilir bağlantılar iletilir. Yardım, açıklamayla birlikte tanımlanır.
- Renderer tarayıcı testleri React DOM ile bileşenleri bağlar ve axe ile erişilebilirliği denetler. İkisi de yalnızca geliştirme bağımlılığıdır.

## Sonuçlar

Yerleşim ve erişilebilir semantik, alan tipi eklentilerinden bağımsızdır. Form ağacı, eklenti registry ve düzenleme katmanları bunları kullanır.
