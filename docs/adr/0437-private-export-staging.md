# ADR 0437 — Export çıktısının özel dosyaya akışı

Durum: Kabul edildi

## Bağlam

Depo adaptörleri yazımdan önce içerik uzunluğunu alır. CSV, JSON, XLSX ve ZIP üreticileri, dosyanın boyutunu ancak yazımı bitirince bilir.

## Karar

Sunucu biçim eklentisini tenant'ın etkin kurulumundan çözer ve çıktıyı sadece çalıştıran kullanıcıya açık bir geçici dosyaya yazar. Yazıcı akışı kapattığında dosya boyutu ölçülür. Salt okunur PostgreSQL işlemi kapandıktan sonra dosya, sabit uzunluk ve SHA-256 ölçümüyle seçilmiş özel depoya akar. İptal ve hata geçici dosyayı kaldırır. POSIX ortamında dosya açıldıktan sonra dizin girdisi kaldırılır, açık dosya tutamacı iş bitene kadar içeriği taşır.

Her iş denemesi kendisine ait yeni bir dosya anahtarı kullanır. Sonuçta kullanılan ana tablonun çıktı satır sayısı ve dosya özeti kayıt işlemine aktarılır. Tamamlanmamış çıktı için kalıcı dosya kaydı üretilmez. İş kaydı ve dosyanın bağlanması ayrı bir kısa işlemde yapılır.

## Sonuçlar

Dosya boyutu çıktı belleğini büyütmez. Sunucunun geçici dizininde, iş sırasında çıktıyı alacak boş alan bulunur. Depo aktarımı yanıt okuma anını açık tutmaz.
