# ADR 0432 — Adres ve matrisin tablo kolonları

Durum: Kabul edildi

## Bağlam

Adres ve seçim matrisi, tabloda ayrı ayrı okunabilecek bileşenler taşır. Matrisin her satırının sırası ve kimliği yayımlanmış alan ayarlarında bulunur.

## Karar

Adres katkısı altı temel adres bileşeni ve ek ülke bileşenleri için kararlı kolonlar döndürür. Saklanan bölge ve ilçe kodları ile eski serbest metin değerleri aynen taşınır. Ek bileşenler JSON metnidir.

Seçim matrisi yapılandırılmış her satır için satır değerinden türetilen kararlı bir kolon verir. Tek seçim saklanan değeri, çok seçim JSON dizisini taşır. Her iki katkı alan ve bileşen adını yerelleştirir. Eksik hücre null olur.

## Sonuçlar

Sabit adres kolonları ve matrisin satır kolonları CSV, JSON ve XLSX yazıcılarıyla aynı SDK katkısını kullanır. Arşivlenmiş yayınların mevcut alan değerleri yeniden biçimlenirken kimlikleri korunur.
