# ADR 0911 — Yanıt düzenlerken yayımlanmış fonksiyonu çalıştır

Durum: Kabul edildi

## Bağlam

Katılımcı yanıtını daha sonra düzenlediğinde veya seçenek aradığında, alanların ilk yayındaki kuralları geçerlidir.

## Karar

Geçerli düzenleme bağlantısı yalnız ilgili yayının kilitli fonksiyonlarını yükler. Sunucu seçenek ve doğrulama taleplerinde aynı kaynakları çözer. Kaynak ilk HTML'de yer almaz. Betikli düzenleme belgesi ADR 0909'daki WebAssembly politikasını kullanır.

## Sonuçlar

Yeni etkin fonksiyon sürümü eski yanıtı değiştirmez. Eksik veya başarısız betik değerlendirmesi sonuç döndürmez.
